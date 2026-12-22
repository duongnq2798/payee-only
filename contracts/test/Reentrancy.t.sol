// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";
import {ReentrantToken, ReentrantPayee, Reenterer, SpyPayee, SpyToken} from "./Mocks.sol";

/// Re-entry from a token or from a native payee, and what the views show inside a callback.
contract ReentrancyTest is Base {
    address payee2 = makeAddr("payee2");

    function _assertAllBlockedByTheGuard(Reenterer r, uint256 n) internal view {
        assertTrue(r.ran(), "the callback ran");
        assertEq(r.attempts(), n);
        for (uint256 i; i < n; ++i) {
            assertFalse(r.succeeded(i), "state-changing re-entry must revert");
            assertEq(r.errorSelector(i), _reentrantCall(), "stopped by the shared guard");
        }
    }

    /// A victim invoice with a clone, funds waiting, a stray token and stray BNB.
    function _victim() internal returns (Terms memory victim, address vv) {
        victim = _terms(address(token), payee2, 50);
        vv = _fund(victim, 1 ether);
        f.settle(victim);
        token.mint(vv, 5 ether);
        other.mint(vv, 2 ether);
        vm.deal(vv, 1 ether);
    }

    function _assertVictimUntouched(Terms memory victim, address vv) internal view {
        assertEq(token.balanceOf(vv), 5 ether);
        assertEq(other.balanceOf(vv), 2 ether);
        assertEq(vv.balance, 1 ether);
        assertEq(_record(victim).totalPaid, 1 ether);
        assertEq(_record(victim).settlements, 1);
    }

    /// A token being swept by settle tries settle and recover, for its own invoice and for
    /// another one, and a direct sweep of the other vault.
    function testReenteringTokenDuringSettleIsBlocked() public {
        ReentrantToken evil = new ReentrantToken();
        Terms memory t = _terms(address(evil), payee, 1);
        address v = f.vaultOf(t);
        evil.mint(v, AMOUNT);
        other.mint(v, 5);
        (Terms memory victim, address vv) = _victim();

        evil.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (t)));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (t, address(other))));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (victim)));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (victim, address(0))));
        f.settle(t);

        _assertAllBlockedByTheGuard(evil, 4);
        assertEq(evil.balanceOf(payee), AMOUNT);
        assertEq(other.balanceOf(v), 5, "the stray token was not recovered from inside the callback");
        _assertRecord(t, AMOUNT, uint64(block.number), uint64(block.number), 1);
        _assertVictimUntouched(victim, vv);
    }

    /// An asset being moved by recover tries the same. Without the guard on recover, the nested
    /// settle of the funded invoice would go through.
    function testReenteringAssetDuringRecoverIsBlocked() public {
        ReentrantToken evil = new ReentrantToken();
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        evil.mint(v, 1);
        other.mint(v, 5);
        (Terms memory victim, address vv) = _victim();

        evil.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (t)));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (t, address(other))));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (victim)));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (victim, address(other))));
        f.recover(t, address(evil));

        _assertAllBlockedByTheGuard(evil, 4);
        assertEq(evil.balanceOf(payee), 1);
        assertEq(token.balanceOf(v), AMOUNT, "the invoice's own token is still waiting");
        assertEq(other.balanceOf(v), 5);
        _assertRecord(t, 0, 0, 0, 0);
        _assertVictimUntouched(victim, vv);
        f.settle(t);
        assertEq(token.balanceOf(payee), AMOUNT);
    }

    function testReenteringNativePayeeDuringSettleIsBlocked() public {
        ReentrantPayee rp = new ReentrantPayee();
        Terms memory t = _terms(address(0), address(rp), 2);
        address v = f.vaultOf(t);
        vm.deal(v, 2 ether);
        token.mint(v, 7);
        (Terms memory victim, address vv) = _victim();

        rp.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (t)));
        rp.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (t, address(token))));
        rp.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (victim)));
        rp.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (victim, address(0))));
        f.settle(t);

        _assertAllBlockedByTheGuard(rp, 4);
        assertEq(address(rp).balance, 2 ether);
        assertEq(token.balanceOf(v), 7);
        assertEq(_record(t).totalPaid, 2 ether, "counted once");
        assertEq(_record(t).settlements, 1);
        _assertVictimUntouched(victim, vv);
    }

    function testReenteringNativePayeeDuringRecoverIsBlocked() public {
        ReentrantPayee rp = new ReentrantPayee();
        Terms memory t = _terms(address(token), address(rp), 3);
        address v = _fund(t, AMOUNT);
        vm.deal(v, 1 ether);
        other.mint(v, 5);

        rp.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (t)));
        rp.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (t, address(other))));
        f.recover(t, address(0));

        _assertAllBlockedByTheGuard(rp, 2);
        assertEq(address(rp).balance, 1 ether);
        assertEq(token.balanceOf(v), AMOUNT);
        assertEq(other.balanceOf(v), 5);
        _assertRecord(t, 0, 0, 0, 0);
    }

    /// A token being swept cannot call the vault of another invoice directly.
    function testTokenCallbackCannotSweepAnotherVault() public {
        ReentrantToken evil = new ReentrantToken();
        Terms memory t = _terms(address(evil), payee, 4);
        evil.mint(f.vaultOf(t), 1);
        (Terms memory victim, address vv) = _victim();

        evil.plan(vv, abi.encodeCall(InvoiceVault.sweep, (address(token), address(evil), 5 ether)));
        evil.plan(vv, abi.encodeCall(InvoiceVault.sweep, (address(0), address(evil), 1 ether)));
        f.settle(t);

        assertEq(evil.attempts(), 2);
        for (uint256 i; i < 2; ++i) {
            assertFalse(evil.succeeded(i));
            assertEq(evil.errorSelector(i), InvoiceVault.OnlyFactory.selector);
        }
        assertEq(token.balanceOf(address(evil)), 0);
        _assertVictimUntouched(victim, vv);
    }

    // ---- views inside a callback (SPEC section 5, rule 1)

    function _seen(SpyPayee spy) internal view returns (SpyPayee.Seen memory s) {
        (s.called, s.status, s.totalPaid, s.pending, s.firstSettledBlock, s.lastSettledBlock, s.settlements) =
            spy.seen();
    }

    /// The record is written before the funds move, so a native payee already sees it.
    function testViewsShowTheNewRecordInsideANativePayeeCallback() public {
        SpyPayee spy = new SpyPayee();
        Terms memory t = _terms(address(0), address(spy), 5);
        address v = f.vaultOf(t);
        spy.watch(f, t);

        vm.deal(v, AMOUNT);
        vm.roll(33);
        f.settle(t);
        SpyPayee.Seen memory s = _seen(spy);
        assertTrue(s.called);
        assertEq(spy.balanceAtCallback(), AMOUNT, "the payee holds the funds");
        assertEq(s.status, uint8(InvoiceFactory.Status.Paid), "and the views already say Paid");
        assertEq(s.totalPaid, AMOUNT);
        assertEq(s.pending, 0);
        assertEq(s.firstSettledBlock, 33);
        assertEq(s.lastSettledBlock, 33);
        assertEq(s.settlements, 1);

        vm.deal(v, 1);
        vm.roll(44);
        f.settle(t);
        s = _seen(spy);
        assertEq(s.status, uint8(InvoiceFactory.Status.Overpaid));
        assertEq(s.totalPaid, AMOUNT + 1);
        assertEq(s.firstSettledBlock, 33);
        assertEq(s.lastSettledBlock, 44);
        assertEq(s.settlements, 2);
    }

    /// The same inside a token callback. Before the token moves the balance, `pending` is still
    /// the token's own answer; the record already counts the amount in flight.
    function testViewsShowTheNewRecordInsideATokenCallback() public {
        SpyToken spy = new SpyToken();
        Terms memory t = _terms(address(spy), payee, 6);
        spy.mint(f.vaultOf(t), AMOUNT);
        spy.watch(f, t);

        vm.roll(33);
        f.settle(t);

        (bool called, uint8 status, uint256 total, uint256 pending, uint64 first, uint64 last, uint64 n) =
            spy.seenBefore();
        assertTrue(called);
        assertEq(status, uint8(InvoiceFactory.Status.Paid));
        assertEq(total, AMOUNT);
        assertEq(pending, AMOUNT, "the token has not moved the balance yet");
        assertEq(first, 33);
        assertEq(last, 33);
        assertEq(n, 1);

        (called, status, total, pending, first, last, n) = spy.seenAfter();
        assertTrue(called);
        assertEq(status, uint8(InvoiceFactory.Status.Paid));
        assertEq(total, AMOUNT);
        assertEq(pending, 0);
        assertEq(n, 1);
    }

    /// recover does not touch the record, also when seen from inside its callback.
    function testViewsShowAnUnchangedRecordInsideARecoverCallback() public {
        SpyPayee spy = new SpyPayee();
        Terms memory t = _terms(address(token), address(spy), 7);
        address v = _fund(t, 40e18);
        spy.watch(f, t);
        vm.roll(33);
        f.settle(t);
        _fund(t, 60e18);
        vm.deal(v, 1 ether);

        vm.roll(44);
        f.recover(t, address(0));
        SpyPayee.Seen memory s = _seen(spy);
        assertTrue(s.called);
        assertEq(spy.balanceAtCallback(), 1 ether);
        assertEq(s.status, uint8(InvoiceFactory.Status.Partial));
        assertEq(s.totalPaid, 40e18);
        assertEq(s.pending, 60e18);
        assertEq(s.lastSettledBlock, 33);
        assertEq(s.settlements, 1);
    }

    /// A hostile asset named in `recover` gets control with the vault as caller. It cannot start
    /// another settle or recover, cannot make the vault sweep, and holds no allowance.
    function testSound_HostileAssetDuringRecoverCannotReachTheOwnToken() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        other.mint(v, 1);
        ReentrantToken evil = new ReentrantToken();
        evil.mint(v, 7);
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.settle, (t)));
        evil.plan(address(f), abi.encodeCall(InvoiceFactory.recover, (t, address(other))));
        evil.plan(v, abi.encodeCall(InvoiceVault.sweep, (address(token), address(evil), AMOUNT)));
        evil.plan(address(token), abi.encodeCall(IERC20.transferFrom, (v, address(evil), AMOUNT)));

        vm.prank(stranger);
        f.recover(t, address(evil));

        assertEq(evil.attempts(), 4);
        for (uint256 i; i < 4; ++i) {
            assertFalse(evil.succeeded(i), "every attempt from inside the callback fails");
        }
        assertEq(evil.errorSelector(0), _reentrantCall());
        assertEq(evil.errorSelector(1), _reentrantCall());
        assertEq(evil.errorSelector(2), InvoiceVault.OnlyFactory.selector);
        assertEq(token.balanceOf(v), AMOUNT, "the invoice's own token did not move");
        assertEq(other.balanceOf(v), 1);
        assertEq(token.balanceOf(address(evil)), 0);
        assertEq(evil.balanceOf(payee), 7);
        _assertRecord(t, 0, 0, 0, 0);
    }
}
