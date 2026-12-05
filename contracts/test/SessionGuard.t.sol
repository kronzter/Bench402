// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {TestUSD} from "../src/TestUSD.sol";
import {SessionGuard} from "../src/SessionGuard.sol";

interface Vm {
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function chainId(uint256 chainId) external;
    function etch(address target, bytes calldata code) external;
    function expectRevert(bytes4 selector) external;
}

contract SessionGuardTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant BUYER = address(0xB0B);
    address private constant LAB = address(0x1AB);
    address private constant OTHER = address(0xBAD);
    uint64 private constant LEASE = 600;
    TestUSD private token;
    SessionGuard private guard;
    uint256 private sessionId;

    function setUp() public {
        token = new TestUSD(LAB);
        guard = new SessionGuard(address(token), LAB, LEASE);
        vm.prank(LAB);
        token.mint(BUYER, 60_000);
        vm.prank(BUYER);
        token.approve(address(guard), 60_000);
        vm.prank(BUYER);
        sessionId = guard.openSession(uint64(block.timestamp + 3600));
    }

    function quote(uint256 nonce) private view returns (SessionGuard.Quote memory q) {
        q = SessionGuard.Quote({
            quoteId: bytes32(nonce),
            sessionId: sessionId,
            buyer: BUYER,
            jobId: keccak256(abi.encode("job", nonce)),
            firmwareHash: keccak256(abi.encode("firmware", nonce)),
            recipeId: 1,
            paramsHash: keccak256("ble.adv.params.v1"),
            amount: 20_000,
            expiresAt: uint64(block.timestamp + 60),
            payee: LAB
        });
    }

    function reserve(uint256 nonce) private returns (uint256 runId) {
        SessionGuard.Quote memory q = quote(nonce);
        vm.prank(BUYER);
        runId = guard.reserve(q);
    }

    function eq(uint256 actual, uint256 expected) private pure {
        require(actual == expected, "unexpected uint");
    }

    function balances(uint256 buyer, uint256 lab, uint256 escrow) private view {
        eq(token.balanceOf(BUYER), buyer);
        eq(token.balanceOf(LAB), lab);
        eq(token.balanceOf(address(guard)), escrow);
    }

    function testTwoRunsPayFailAndPassThirdReachesCapThenClose() public {
        eq(token.allowance(BUYER, address(guard)), 0);
        balances(0, 0, 60_000);
        uint256 first = reserve(1);
        vm.prank(LAB);
        guard.settle(first, SessionGuard.Outcome.Fail, keccak256("fail evidence"));
        balances(0, 20_000, 40_000);
        uint256 second = reserve(2);
        vm.prank(LAB);
        guard.settle(second, SessionGuard.Outcome.Pass, keccak256("pass evidence"));
        balances(0, 40_000, 20_000);
        (, uint128 available,, uint8 runCount,,) = guard.sessions(sessionId);
        eq(available, 20_000);
        eq(runCount, 2);
        SessionGuard.Quote memory third = quote(3);
        vm.expectRevert(SessionGuard.RunCapExceeded.selector);
        vm.prank(BUYER);
        guard.reserve(third);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        balances(20_000, 40_000, 0);
        vm.expectRevert(SessionGuard.SessionClosed.selector);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
    }

    function testDuplicateQuoteIdCannotReserveChangedTerms() public {
        reserve(1);
        SessionGuard.Quote memory duplicate = quote(1);
        duplicate.firmwareHash = keccak256("changed firmware");
        vm.expectRevert(SessionGuard.DuplicateQuote.selector);
        vm.prank(BUYER);
        guard.reserve(duplicate);
        balances(0, 0, 60_000);
    }

    function testWrongCallerCannotReserveOrClose() public {
        SessionGuard.Quote memory q = quote(1);
        vm.expectRevert(SessionGuard.NotBuyer.selector);
        vm.prank(OTHER);
        guard.reserve(q);
        vm.expectRevert(SessionGuard.NotBuyer.selector);
        vm.prank(OTHER);
        guard.closeSession(sessionId);
        balances(0, 0, 60_000);
    }

    function testQuoteExpiresAtExactBoundary() public {
        SessionGuard.Quote memory q = quote(1);
        vm.warp(q.expiresAt);
        vm.expectRevert(SessionGuard.QuoteExpired.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        balances(0, 0, 60_000);
    }

    function testQuoteAcceptedImmediatelyBeforeExpiry() public {
        SessionGuard.Quote memory q = quote(1);
        vm.warp(q.expiresAt - 1);
        vm.prank(BUYER);
        guard.reserve(q);
    }

    function testUnauthorizedSettlementAndRefund() public {
        uint256 runId = reserve(1);
        vm.expectRevert(SessionGuard.NotLab.selector);
        vm.prank(BUYER);
        guard.settle(runId, SessionGuard.Outcome.Pass, bytes32(0));
        vm.expectRevert(SessionGuard.NotLab.selector);
        vm.prank(OTHER);
        guard.refund(runId, bytes32(0));
        balances(0, 0, 60_000);
    }

    function testLabRefundReturnsReservedFundsOnceAndCloseRecoversRemainder() public {
        uint256 runId = reserve(1);
        balances(0, 0, 60_000);
        vm.prank(LAB);
        guard.refund(runId, keccak256("instrument unavailable"));
        balances(20_000, 0, 40_000);
        vm.expectRevert(SessionGuard.RunNotReserved.selector);
        vm.prank(LAB);
        guard.refund(runId, bytes32(0));
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        balances(60_000, 0, 0);
    }

    function testTimeoutBeforeLeaseRefusedAtLeaseRefundsOnce() public {
        uint256 deadline = block.timestamp + LEASE;
        uint256 runId = reserve(1);
        vm.warp(deadline - 1);
        vm.expectRevert(SessionGuard.LeaseNotExpired.selector);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        vm.warp(deadline);
        vm.expectRevert(SessionGuard.NotBuyer.selector);
        vm.prank(OTHER);
        guard.claimTimeout(runId);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        balances(20_000, 0, 40_000);
        vm.expectRevert(SessionGuard.RunNotReserved.selector);
        vm.prank(LAB);
        guard.settle(runId, SessionGuard.Outcome.Pass, bytes32(0));
        vm.expectRevert(SessionGuard.RunNotReserved.selector);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        balances(20_000, 0, 40_000);
    }

    function testSettleImmediatelyBeforeLeaseThenTimeoutCannotTransfer() public {
        uint256 deadline = block.timestamp + LEASE;
        uint256 runId = reserve(1);
        vm.warp(deadline - 1);
        vm.prank(LAB);
        guard.settle(runId, SessionGuard.Outcome.Pass, bytes32(0));
        vm.warp(deadline);
        vm.expectRevert(SessionGuard.RunNotReserved.selector);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        balances(0, 20_000, 40_000);
    }

    function testSettleAtLeaseExpiryRefusedBuyerKeepsTimeoutClaim() public {
        uint256 deadline = block.timestamp + LEASE;
        uint256 runId = reserve(1);
        vm.warp(deadline);
        vm.expectRevert(SessionGuard.LeaseExpired.selector);
        vm.prank(LAB);
        guard.settle(runId, SessionGuard.Outcome.Fail, bytes32(0));
        balances(0, 0, 60_000);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        balances(20_000, 0, 40_000);
    }

    function testCloseCannotWithdrawLiveReservationEvenAfterSessionExpiry() public {
        uint256 runId = reserve(1);
        vm.expectRevert(SessionGuard.LiveReservation.selector);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        vm.warp(block.timestamp + 3600);
        vm.expectRevert(SessionGuard.LiveReservation.selector);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        balances(0, 0, 60_000);
        vm.prank(BUYER);
        guard.claimTimeout(runId);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        balances(60_000, 0, 0);
    }

    function testWrongTermsRejected() public {
        SessionGuard.Quote memory q = quote(1);
        q.payee = OTHER;
        vm.expectRevert(SessionGuard.InvalidPayee.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        q = quote(1);
        q.buyer = OTHER;
        vm.expectRevert(SessionGuard.NotBuyer.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        q = quote(1);
        q.amount = 20_001;
        vm.expectRevert(SessionGuard.InvalidPrice.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        q = quote(1);
        q.recipeId = 2;
        vm.expectRevert(SessionGuard.RecipeNotAllowed.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        balances(0, 0, 60_000);
    }

    function testSessionExpiryAndUnknownSession() public {
        vm.warp(block.timestamp + 3600);
        SessionGuard.Quote memory q = quote(1);
        vm.expectRevert(SessionGuard.SessionExpired.selector);
        vm.prank(BUYER);
        guard.reserve(q);
        q.sessionId = 999;
        vm.expectRevert(SessionGuard.NotBuyer.selector);
        vm.prank(BUYER);
        guard.reserve(q);
    }

    function testInvalidOutcomeDoesNotPay() public {
        uint256 runId = reserve(1);
        vm.expectRevert(SessionGuard.InvalidOutcome.selector);
        vm.prank(LAB);
        guard.settle(runId, SessionGuard.Outcome.None, bytes32(0));
        balances(0, 0, 60_000);
    }

    function testOpenRequiresExactFundedAllowance() public {
        vm.prank(LAB);
        token.mint(OTHER, 60_000);
        vm.prank(OTHER);
        token.approve(address(guard), 59_999);
        vm.expectRevert(TestUSD.InsufficientAllowance.selector);
        vm.prank(OTHER);
        guard.openSession(uint64(block.timestamp + 60));
        eq(token.balanceOf(OTHER), 60_000);
    }

    function testQuoteHashBindsEveryTermAndDomain() public {
        SessionGuard.Quote memory q = quote(1);
        bytes32 digest = guard.hashQuote(q);
        SessionGuard.Quote memory changed = quote(2);
        require(guard.hashQuote(changed) != digest, "quote nonce/job/firmware binding");
        q.quoteId = bytes32(uint256(2));
        require(guard.hashQuote(q) != digest, "quote ID binding");
        q = quote(1);
        q.sessionId++;
        require(guard.hashQuote(q) != digest, "session binding");
        q = quote(1);
        q.buyer = OTHER;
        require(guard.hashQuote(q) != digest, "buyer binding");
        q = quote(1);
        q.jobId = bytes32(0);
        require(guard.hashQuote(q) != digest, "job binding");
        q = quote(1);
        q.firmwareHash = bytes32(0);
        require(guard.hashQuote(q) != digest, "firmware binding");
        q = quote(1);
        q.recipeId++;
        require(guard.hashQuote(q) != digest, "recipe binding");
        q = quote(1);
        q.paramsHash = bytes32(0);
        require(guard.hashQuote(q) != digest, "params binding");
        q = quote(1);
        q.amount++;
        require(guard.hashQuote(q) != digest, "amount binding");
        q = quote(1);
        q.expiresAt++;
        require(guard.hashQuote(q) != digest, "expiry binding");
        q = quote(1);
        q.payee = OTHER;
        require(guard.hashQuote(q) != digest, "payee binding");
        q = quote(1);
        SessionGuard another = new SessionGuard(address(token), LAB, LEASE);
        require(another.hashQuote(q) != digest, "guard binding");
        vm.chainId(block.chainid + 1);
        require(guard.hashQuote(q) != digest, "chain binding");
    }

    function testCastEncodingVectorMatchesSolidity() public {
        // Published cast ABI vector at artifacts/quote-vector.json; TS consumes the same vector.
        address vectorGuard = 0x1111111111111111111111111111111111111111;
        vm.etch(vectorGuard, address(guard).code);
        vm.chainId(31337);
        SessionGuard.Quote memory q = SessionGuard.Quote({
            quoteId: bytes32(uint256(1)),
            sessionId: 1,
            buyer: 0x2222222222222222222222222222222222222222,
            jobId: bytes32(uint256(2)),
            firmwareHash: bytes32(uint256(3)),
            recipeId: 1,
            paramsHash: bytes32(uint256(4)),
            amount: 20_000,
            expiresAt: 2_000_000_000,
            payee: 0x3333333333333333333333333333333333333333
        });
        require(
            SessionGuard(vectorGuard).hashQuote(q)
                == 0x84c7a29fc7174351389b9c5c2171376b1defa7b4443105482099ab7993ce316c,
            "cast/Solidity encoding mismatch"
        );
    }

    function testTwoLiveReservationsRemainEscrowedUntilEachTerminal() public {
        uint256 first = reserve(1);
        uint256 second = reserve(2);
        vm.prank(LAB);
        guard.refund(first, bytes32(0));
        balances(20_000, 0, 40_000);
        vm.expectRevert(SessionGuard.LiveReservation.selector);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        vm.prank(LAB);
        guard.settle(second, SessionGuard.Outcome.Pass, bytes32(0));
        balances(20_000, 20_000, 20_000);
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        balances(40_000, 20_000, 0);
    }

    function testPackedRunAndSessionGettersAndBounds() public {
        uint64 expiry = uint64(block.timestamp + 3600);
        (address buyer, uint128 available, uint64 expiresAt, uint8 runCount, uint8 liveReservations, bool closed) =
            guard.sessions(sessionId);
        require(buyer == BUYER && available == 60_000 && expiresAt == expiry, "initial session");
        require(runCount == 0 && liveReservations == 0 && !closed, "initial counts");

        uint256 runId = reserve(1);
        (uint256 rSessionId, uint64 leaseDeadline, uint8 status) = guard.runs(runId);
        eq(rSessionId, sessionId);
        eq(leaseDeadline, block.timestamp + LEASE);
        eq(status, 1);

        vm.prank(LAB);
        guard.settle(runId, SessionGuard.Outcome.Pass, bytes32(0));
        (,, status) = guard.runs(runId);
        eq(status, 2);

        vm.expectRevert(SessionGuard.InvalidConfiguration.selector);
        new SessionGuard(address(token), LAB, 365 days + 1);
    }

    function testFuzzTerminalConservation(uint8 selectedOutcome, bytes32 evidence) public {
        uint256 runId = reserve(1);
        uint256 outcome = uint256(selectedOutcome) % 3;
        if (outcome == 0) {
            vm.prank(LAB);
            guard.settle(runId, SessionGuard.Outcome.Fail, evidence);
            balances(0, 20_000, 40_000);
        } else if (outcome == 1) {
            vm.prank(LAB);
            guard.refund(runId, evidence);
            balances(20_000, 0, 40_000);
        } else {
            vm.warp(block.timestamp + LEASE);
            vm.prank(BUYER);
            guard.claimTimeout(runId);
            balances(20_000, 0, 40_000);
        }
        vm.prank(BUYER);
        guard.closeSession(sessionId);
        eq(token.balanceOf(address(guard)), 0);
        eq(token.balanceOf(BUYER) + token.balanceOf(LAB), 60_000);
    }
}
