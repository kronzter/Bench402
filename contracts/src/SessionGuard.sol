// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestUSD} from "./TestUSD.sol";

/// @notice One fixed-price ble.adv recipe and two reserved runs per funded buyer session.
/// @dev The lab authenticates stored server quotes before running hardware; hashes are not signatures.
contract SessionGuard {
    uint128 public constant SESSION_BUDGET = 60_000;
    uint128 public constant PRICE = 20_000;
    uint8 public constant MAX_RUNS = 2;
    uint8 public constant RECIPE_ID = 1;
    bytes32 public constant QUOTE_TYPEHASH = keccak256(
        "bench402.quote.v1(uint256 chainId,address guard,bytes32 quoteId,uint256 sessionId,address buyer,bytes32 jobId,bytes32 firmwareHash,uint8 recipeId,bytes32 paramsHash,uint128 amount,uint64 expiresAt,address payee)"
    );

    enum Outcome {
        None,
        Pass,
        Fail
    }

    enum Status {
        None,
        Reserved,
        Settled,
        Refunded,
        TimedOut
    }

    struct Quote {
        bytes32 quoteId;
        uint256 sessionId;
        address buyer;
        bytes32 jobId;
        bytes32 firmwareHash;
        uint8 recipeId;
        bytes32 paramsHash;
        uint128 amount;
        uint64 expiresAt;
        address payee;
    }

    struct Session {
        address buyer;
        uint128 available;
        uint64 expiresAt;
        uint8 runCount;
        uint8 liveReservations;
        bool closed;
    }

    struct Run {
        uint256 sessionId;
        bytes32 quoteHash;
        bytes32 jobId;
        bytes32 firmwareHash;
        bytes32 paramsHash;
        uint64 leaseDeadline;
        Status status;
    }

    TestUSD public immutable token;
    address public immutable lab;
    uint64 public immutable leaseDuration;
    uint256 public nextSessionId = 1;
    uint256 public nextRunId = 1;
    mapping(uint256 => Session) public sessions;
    mapping(uint256 => Run) public runs;
    mapping(uint256 => mapping(bytes32 => bool)) public usedQuoteIds;

    error InvalidConfiguration();
    error NotBuyer();
    error NotLab();
    error SessionExpired();
    error SessionClosed();
    error QuoteExpired();
    error InvalidPayee();
    error InvalidPrice();
    error RecipeNotAllowed();
    error DuplicateQuote();
    error RunCapExceeded();
    error InsufficientBudget();
    error LiveReservation();
    error RunNotReserved();
    error LeaseExpired();
    error LeaseNotExpired();
    error InvalidOutcome();
    error TokenTransferFailed();

    event SessionOpened(uint256 indexed sessionId, address indexed buyer, uint128 budget, uint64 expiresAt);
    event RunReserved(
        uint256 indexed runId,
        uint256 indexed sessionId,
        address indexed buyer,
        bytes32 quoteHash,
        bytes32 jobId,
        bytes32 firmwareHash,
        bytes32 paramsHash,
        uint128 amount,
        address payee,
        uint64 leaseDeadline
    );
    event RunSettled(uint256 indexed runId, Outcome outcome, bytes32 evidenceHash);
    event RunRefunded(uint256 indexed runId, bytes32 reasonHash);
    event RunTimedOut(uint256 indexed runId);
    event SessionClosedEvent(uint256 indexed sessionId, uint128 returnedAmount);

    constructor(address token_, address lab_, uint64 leaseDuration_) {
        if (token_.code.length == 0 || lab_ == address(0) || leaseDuration_ == 0) {
            revert InvalidConfiguration();
        }
        token = TestUSD(token_);
        lab = lab_;
        leaseDuration = leaseDuration_;
    }

    function openSession(uint64 expiresAt) external returns (uint256 sessionId) {
        // Chain time intentionally defines session expiry; no random-number use.
        // forge-lint: disable-next-line(block-timestamp)
        if (expiresAt <= block.timestamp) revert SessionExpired();
        sessionId = nextSessionId++;
        sessions[sessionId] = Session(msg.sender, SESSION_BUDGET, expiresAt, 0, 0, false);
        if (!token.transferFrom(msg.sender, address(this), SESSION_BUDGET)) revert TokenTransferFailed();
        emit SessionOpened(sessionId, msg.sender, SESSION_BUDGET, expiresAt);
    }

    /// @notice abi.encode(typehash, chainId, guard, Quote) with fixed-width fields; no packed encoding.
    function hashQuote(Quote calldata q) public view returns (bytes32) {
        return keccak256(abi.encode(QUOTE_TYPEHASH, block.chainid, address(this), q));
    }

    function reserve(Quote calldata q) external returns (uint256 runId) {
        Session storage session = sessions[q.sessionId];
        if (msg.sender != session.buyer || q.buyer != session.buyer) revert NotBuyer();
        if (session.closed) revert SessionClosed();
        // Chain time is the shared expiry authority for quotes and sessions.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= session.expiresAt) revert SessionExpired();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= q.expiresAt) revert QuoteExpired();
        if (q.payee != lab) revert InvalidPayee();
        if (q.amount != PRICE) revert InvalidPrice();
        if (q.recipeId != RECIPE_ID) revert RecipeNotAllowed();
        if (usedQuoteIds[q.sessionId][q.quoteId]) revert DuplicateQuote();
        if (session.runCount >= MAX_RUNS) revert RunCapExceeded();
        if (session.available < PRICE) revert InsufficientBudget();

        usedQuoteIds[q.sessionId][q.quoteId] = true;
        session.available -= PRICE;
        session.runCount++;
        session.liveReservations++;
        runId = nextRunId++;
        // The lease is configured at deployment and timestamps remain uint256 until checked conversion.
        uint256 deadline = block.timestamp + leaseDuration;
        if (deadline > type(uint64).max) revert InvalidConfiguration();
        // Checked against uint64.max immediately above.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 leaseDeadline = uint64(deadline);
        bytes32 quoteHash = hashQuote(q);
        runs[runId] = Run(q.sessionId, quoteHash, q.jobId, q.firmwareHash, q.paramsHash, leaseDeadline, Status.Reserved);
        emit RunReserved(
            runId, q.sessionId, q.buyer, quoteHash, q.jobId, q.firmwareHash, q.paramsHash, PRICE, lab, leaseDeadline
        );
    }

    function settle(uint256 runId, Outcome outcome, bytes32 evidenceHash) external {
        if (msg.sender != lab) revert NotLab();
        Run storage run = _reserved(runId);
        // Settlement is excluded at the exact chain-time timeout boundary.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= run.leaseDeadline) revert LeaseExpired();
        if (outcome != Outcome.Pass && outcome != Outcome.Fail) revert InvalidOutcome();
        _terminal(run, Status.Settled);
        if (!token.transfer(lab, PRICE)) revert TokenTransferFailed();
        emit RunSettled(runId, outcome, evidenceHash);
    }

    /// @notice Refunds go directly to the buyer; refunded reservations still consume the run cap.
    function refund(uint256 runId, bytes32 reasonHash) external {
        if (msg.sender != lab) revert NotLab();
        Run storage run = _reserved(runId);
        _terminal(run, Status.Refunded);
        if (!token.transfer(sessions[run.sessionId].buyer, PRICE)) revert TokenTransferFailed();
        emit RunRefunded(runId, reasonHash);
    }

    function claimTimeout(uint256 runId) external {
        Run storage run = _reserved(runId);
        if (msg.sender != sessions[run.sessionId].buyer) revert NotBuyer();
        // The buyer timeout is valid at the exact chain-time lease boundary.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < run.leaseDeadline) revert LeaseNotExpired();
        _terminal(run, Status.TimedOut);
        if (!token.transfer(msg.sender, PRICE)) revert TokenTransferFailed();
        emit RunTimedOut(runId);
    }

    function closeSession(uint256 sessionId) external {
        Session storage session = sessions[sessionId];
        if (msg.sender != session.buyer) revert NotBuyer();
        if (session.closed) revert SessionClosed();
        if (session.liveReservations != 0) revert LiveReservation();
        uint128 returnedAmount = session.available;
        session.available = 0;
        session.closed = true;
        if (!token.transfer(msg.sender, returnedAmount)) revert TokenTransferFailed();
        emit SessionClosedEvent(sessionId, returnedAmount);
    }

    function _reserved(uint256 runId) private view returns (Run storage run) {
        run = runs[runId];
        if (run.status != Status.Reserved) revert RunNotReserved();
    }

    function _terminal(Run storage run, Status status) private {
        run.status = status;
        sessions[run.sessionId].liveReservations--;
    }
}
