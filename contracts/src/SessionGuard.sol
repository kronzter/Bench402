// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestUSD} from "./TestUSD.sol";

/// @notice One fixed-price ble.adv recipe and two reserved runs per funded buyer session.
/// @dev The lab authenticates stored server quotes before running hardware; hashes are not signatures.
contract SessionGuard {
    uint256 private constant SESSION_BUDGET = 60_000;
    uint256 private constant PRICE = 20_000;
    uint256 private constant MAX_RUNS = 2;
    uint8 private constant RECIPE_ID = 1;
    uint256 private constant STATUS_RESERVED = 1;
    uint256 private constant STATUS_SETTLED = 2;
    uint256 private constant STATUS_REFUNDED = 3;
    uint256 private constant STATUS_TIMED_OUT = 4;
    uint256 private constant AVAILABLE_MASK = uint256(type(uint32).max) << 160;
    uint256 private constant CLOSED_BIT = uint256(1) << 248;
    uint256 private constant STATUS_MASK = uint256(0xff) << 192;
    bytes32 private constant QUOTE_TYPEHASH = keccak256(
        "bench402.quote.v1(uint256 chainId,address guard,bytes32 quoteId,uint256 sessionId,address buyer,bytes32 jobId,bytes32 firmwareHash,uint8 recipeId,bytes32 paramsHash,uint128 amount,uint64 expiresAt,address payee)"
    );

    enum Outcome {
        None,
        Pass,
        Fail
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

    TestUSD public immutable token;
    address public immutable lab;
    uint64 public immutable leaseDuration;
    uint128 private _sessionCount;
    uint128 private _runCount;
    mapping(uint256 => uint256) private _sessions;
    mapping(uint256 => uint256) private _runs;
    mapping(uint256 => mapping(bytes32 => bool)) private _usedQuoteIds;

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
        if (token_.code.length == 0 || lab_ == address(0) || leaseDuration_ == 0 || leaseDuration_ > 365 days) {
            revert InvalidConfiguration();
        }
        token = TestUSD(token_);
        lab = lab_;
        leaseDuration = leaseDuration_;
    }

    function nextSessionId() external view returns (uint256) {
        unchecked {
            return _sessionCount + 1;
        }
    }

    function nextRunId() external view returns (uint256) {
        unchecked {
            return _runCount + 1;
        }
    }

    function sessions(uint256 sessionId)
        external
        view
        returns (
            address buyer,
            uint128 available,
            uint64 expiresAt,
            uint8 runCount,
            uint8 liveReservations,
            bool closed
        )
    {
        uint256 s = _sessions[sessionId];
        // Bit offsets match the packed layout written by openSession/reserve/closeSession.
        // forge-lint: disable-next-line(unsafe-typecast)
        buyer = address(uint160(s));
        // forge-lint: disable-next-line(unsafe-typecast)
        available = uint32(s >> 160);
        // forge-lint: disable-next-line(unsafe-typecast)
        expiresAt = uint40(s >> 192);
        // forge-lint: disable-next-line(unsafe-typecast)
        runCount = uint8(s >> 232);
        // forge-lint: disable-next-line(unsafe-typecast)
        liveReservations = uint8(s >> 240);
        closed = (s & CLOSED_BIT) != 0;
    }

    function runs(uint256 runId) external view returns (uint256 sessionId, uint64 leaseDeadline, uint8 status) {
        uint256 r = _runs[runId];
        // Bit offsets match the packed layout written by reserve/_terminal.
        // forge-lint: disable-next-line(unsafe-typecast)
        sessionId = uint128(r);
        // forge-lint: disable-next-line(unsafe-typecast)
        leaseDeadline = uint64(r >> 128);
        // forge-lint: disable-next-line(unsafe-typecast)
        status = uint8(r >> 192);
    }

    function openSession(uint64 expiresAt) external returns (uint256 sessionId) {
        // Chain time intentionally defines session expiry; no random-number use.
        // forge-lint: disable-next-line(block-timestamp)
        if (expiresAt <= block.timestamp || expiresAt > type(uint40).max) revert SessionExpired();
        unchecked {
            sessionId = ++_sessionCount;
        }
        _sessions[sessionId] = uint256(uint160(msg.sender)) | (SESSION_BUDGET << 160) | (uint256(expiresAt) << 192);
        if (!token.transferFrom(msg.sender, address(this), SESSION_BUDGET)) revert TokenTransferFailed();
        // SESSION_BUDGET is 60_000 (< uint128.max).
        // forge-lint: disable-next-line(unsafe-typecast)
        emit SessionOpened(sessionId, msg.sender, uint128(SESSION_BUDGET), expiresAt);
    }

    /// @notice abi.encode(typehash, chainId, guard, Quote) with fixed-width fields; no packed encoding.
    function hashQuote(Quote calldata q) public view returns (bytes32) {
        return keccak256(abi.encode(QUOTE_TYPEHASH, block.chainid, address(this), q));
    }

    function reserve(Quote calldata q) external returns (uint256 runId) {
        uint256 s = _sessions[q.sessionId];
        // forge-lint: disable-next-line(unsafe-typecast)
        address buyer = address(uint160(s));
        if (msg.sender != buyer || q.buyer != buyer) revert NotBuyer();
        if ((s & CLOSED_BIT) != 0) revert SessionClosed();
        // Chain time is the shared expiry authority for quotes and sessions.
        // forge-lint: disable-next-line(block-timestamp,unsafe-typecast)
        if (block.timestamp >= uint40(s >> 192)) revert SessionExpired();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= q.expiresAt) revert QuoteExpired();
        if (q.payee != lab) revert InvalidPayee();
        if (q.amount != PRICE) revert InvalidPrice();
        if (q.recipeId != RECIPE_ID) revert RecipeNotAllowed();
        if (_usedQuoteIds[q.sessionId][q.quoteId]) revert DuplicateQuote();
        // forge-lint: disable-next-line(unsafe-typecast)
        if (uint8(s >> 232) >= MAX_RUNS) revert RunCapExceeded();

        _usedQuoteIds[q.sessionId][q.quoteId] = true;
        uint64 leaseDeadline;
        unchecked {
            // Checked runCount < MAX_RUNS (2) and available == SESSION_BUDGET - runCount * PRICE >= PRICE.
            _sessions[q.sessionId] = s - (PRICE << 160) + (uint256(1) << 232) + (uint256(1) << 240);
            runId = ++_runCount;
            // Lease duration <= 365 days and session expiry <= uint40.max ensure block.timestamp + leaseDuration fits uint64.
            // forge-lint: disable-next-line(unsafe-typecast)
            leaseDeadline = uint64(block.timestamp + leaseDuration);
        }
        bytes32 quoteHash = hashQuote(q);
        // q.sessionId fits uint128 because _sessionCount is uint128 and buyer != 0 verified above.
        // forge-lint: disable-next-line(unsafe-typecast)
        _runs[runId] = uint256(uint128(q.sessionId)) | (uint256(leaseDeadline) << 128) | (STATUS_RESERVED << 192);
        emit RunReserved(
            runId, q.sessionId, q.buyer, quoteHash, q.jobId, q.firmwareHash, q.paramsHash, q.amount, lab, leaseDeadline
        );
    }

    function settle(uint256 runId, Outcome outcome, bytes32 evidenceHash) external {
        if (msg.sender != lab) revert NotLab();
        uint256 r = _reserved(runId);
        // Settlement is excluded at the exact chain-time timeout boundary.
        // forge-lint: disable-next-line(block-timestamp,unsafe-typecast)
        if (block.timestamp >= uint64(r >> 128)) revert LeaseExpired();
        if (outcome != Outcome.Pass && outcome != Outcome.Fail) revert InvalidOutcome();
        _terminal(runId, r, STATUS_SETTLED, lab);
        emit RunSettled(runId, outcome, evidenceHash);
    }

    /// @notice Refunds go directly to the buyer; refunded reservations still consume the run cap.
    function refund(uint256 runId, bytes32 reasonHash) external {
        if (msg.sender != lab) revert NotLab();
        uint256 r = _reserved(runId);
        // forge-lint: disable-next-line(unsafe-typecast)
        _terminal(runId, r, STATUS_REFUNDED, address(uint160(_sessions[uint128(r)])));
        emit RunRefunded(runId, reasonHash);
    }

    function claimTimeout(uint256 runId) external {
        uint256 r = _reserved(runId);
        // forge-lint: disable-next-line(unsafe-typecast)
        if (msg.sender != address(uint160(_sessions[uint128(r)]))) revert NotBuyer();
        // The buyer timeout is valid at the exact chain-time lease boundary.
        // forge-lint: disable-next-line(block-timestamp,unsafe-typecast)
        if (block.timestamp < uint64(r >> 128)) revert LeaseNotExpired();
        _terminal(runId, r, STATUS_TIMED_OUT, msg.sender);
        emit RunTimedOut(runId);
    }

    function closeSession(uint256 sessionId) external {
        uint256 s = _sessions[sessionId];
        // forge-lint: disable-next-line(unsafe-typecast)
        if (msg.sender != address(uint160(s))) revert NotBuyer();
        if ((s & CLOSED_BIT) != 0) revert SessionClosed();
        // forge-lint: disable-next-line(unsafe-typecast)
        if (uint8(s >> 240) != 0) revert LiveReservation();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 returnedAmount = uint32(s >> 160);
        _sessions[sessionId] = (s & ~AVAILABLE_MASK) | CLOSED_BIT;
        _send(msg.sender, returnedAmount);
        emit SessionClosedEvent(sessionId, returnedAmount);
    }

    function _reserved(uint256 runId) private view returns (uint256 r) {
        r = _runs[runId];
        // forge-lint: disable-next-line(unsafe-typecast)
        if (uint8(r >> 192) != STATUS_RESERVED) revert RunNotReserved();
    }

    function _terminal(uint256 runId, uint256 r, uint256 status, address recipient) private {
        _runs[runId] = (r & ~STATUS_MASK) | (status << 192);
        unchecked {
            // forge-lint: disable-next-line(unsafe-typecast)
            _sessions[uint128(r)] -= (uint256(1) << 240);
        }
        _send(recipient, PRICE);
    }

    function _send(address to, uint256 amount) private {
        if (!token.transfer(to, amount)) revert TokenTransferFailed();
    }
}
