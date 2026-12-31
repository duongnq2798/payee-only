// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Vm} from "forge-std/Test.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";
import {RejectingPayee, FakeBalanceToken, ShortAnswerToken, MockNft, MockMultiToken} from "./Mocks.sol";

/// SPEC section 5, rule 6: an ERC-20 token or native BNB other than the invoice's own token is not stuck
/// at an invoice address. It can only go to the committed payee, and the record does not change.
contract RecoverTest is Base {
    function testRecoverOtherTokenBeforeCloneExists() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        other.mint(v, 5 ether);
        assertEq(v.code.length, 0);

        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.AssetRecovered(f.invoiceId(t), payee, address(other), 5 ether, v);
        vm.prank(stranger);
        uint256 amount = f.recover(t, address(other));

        assertEq(amount, 5 ether);
        assertEq(other.balanceOf(payee), 5 ether);
        assertEq(other.balanceOf(v), 0);
        assertEq(other.balanceOf(stranger), 0);
        assertGt(v.code.length, 0, "recover deployed the clone");
        _assertRecord(t, 0, 0, 0, 0);
        _assertStatus(t, InvoiceFactory.Status.None);
    }

    function testRecoverOtherTokenAfterCloneExists() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        vm.roll(40);
        f.settle(t);
        assertGt(v.code.length, 0);
        other.mint(v, 5 ether);

        vm.roll(50);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.AssetRecovered(f.invoiceId(t), payee, address(other), 5 ether, v);
        assertEq(f.recover(t, address(other)), 5 ether);
        assertEq(other.balanceOf(payee), 5 ether);
        _assertRecord(t, AMOUNT, 40, 40, 1);
        _assertStatus(t, InvoiceFactory.Status.Paid);
    }

    function testRecoverNativeBnbOnTokenInvoiceBeforeCloneExists() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        vm.deal(v, 1 ether);

        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.AssetRecovered(f.invoiceId(t), payee, address(0), 1 ether, v);
        vm.prank(stranger);
        assertEq(f.recover(t, address(0)), 1 ether);

        assertEq(payee.balance, 1 ether);
        assertEq(v.balance, 0);
        assertEq(stranger.balance, 0);
        assertGt(v.code.length, 0);
        _assertRecord(t, 0, 0, 0, 0);
    }

    function testRecoverNativeBnbOnTokenInvoiceAfterCloneExists() public {
        Terms memory t = _terms();
        address v = _fund(t, 1);
        f.settle(t);
        vm.deal(v, 2 ether);
        assertEq(f.recover(t, address(0)), 2 ether);
        assertEq(payee.balance, 2 ether);
        _assertRecord(t, 1, uint64(block.number), uint64(block.number), 1);
    }

    function testRecoverTokenSentToANativeInvoice() public {
        Terms memory t = _terms(address(0), payee, 7);
        address v = f.vaultOf(t);
        token.mint(v, 9);
        vm.deal(v, 1 ether);
        assertEq(f.recover(t, address(token)), 9);
        assertEq(token.balanceOf(payee), 9);
        assertEq(v.balance, 1 ether, "the invoice's own asset stays for settle");
        _assertRecord(t, 0, 0, 0, 0);
        assertEq(f.settle(t), 1 ether);
        assertEq(payee.balance, 1 ether);
    }

    function testRecoverOwnTokenReverts() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        vm.expectRevert(InvoiceFactory.NotRecoverable.selector);
        f.recover(t, address(token));
        assertEq(token.balanceOf(v), AMOUNT);
        assertEq(token.balanceOf(payee), 0);

        Terms memory n = _terms(address(0), payee, 8);
        vm.deal(f.vaultOf(n), 1 ether);
        vm.expectRevert(InvoiceFactory.NotRecoverable.selector);
        f.recover(n, address(0));
        assertEq(payee.balance, 0);
    }

    function testRecoverZeroBalanceRevertsAndLeavesNoCode() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT); // only the invoice's own token is there
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.recover(t, address(other));
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.recover(t, address(0));
        assertEq(v.code.length, 0);
        assertEq(token.balanceOf(v), AMOUNT);
    }

    function testRecoverOfAnAssetWithoutCodeOrWithAShortAnswerIsNothingToSettle() public {
        Terms memory t = _terms();
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.recover(t, makeAddr("no code"));
        ShortAnswerToken short = new ShortAnswerToken();
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.recover(t, address(short));
    }

    function testRecoverWithAlteredTermsCannotReachTheFunds() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        other.mint(v, 5 ether);
        vm.deal(v, 1 ether);
        Terms[4] memory evil = [_terms(), _terms(), _terms(), _terms()];
        evil[0].payee = stranger;
        evil[1].amount = 1;
        evil[2].expiry += 1;
        evil[3].refHash = bytes32(uint256(1));
        for (uint256 i; i < evil.length; ++i) {
            assertTrue(f.vaultOf(evil[i]) != v);
            vm.startPrank(stranger);
            vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
            f.recover(evil[i], address(other));
            vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
            f.recover(evil[i], address(0));
            vm.stopPrank();
        }
        // terms that name the stray asset as the invoice token also lead elsewhere
        Terms memory renamed = _terms();
        renamed.token = address(other);
        assertTrue(f.vaultOf(renamed) != v);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(renamed);

        assertEq(other.balanceOf(v), 5 ether);
        assertEq(v.balance, 1 ether);
        assertEq(other.balanceOf(stranger), 0);
        assertEq(stranger.balance, 0);
    }

    /// The inverse of the reviewer's proof of concept: nothing is stuck any more.
    function testWrongAssetsAtAnInvoiceAddressAreNotStuck() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        other.mint(v, 5 ether);
        vm.deal(v, 1 ether);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        f.recover(t, address(other));
        f.recover(t, address(0));
        assertEq(other.balanceOf(payee), 5 ether);
        assertEq(payee.balance, 1 ether);
        assertEq(other.balanceOf(v), 0);
        assertEq(v.balance, 0);
    }

    function testRecoverLeavesTheRecordAndTheOwnTokenUntouched() public {
        Terms memory t = _terms();
        address v = _fund(t, 60e18);
        vm.roll(11);
        f.settle(t);
        _fund(t, 40e18); // waiting for the next settle
        other.mint(v, 3);
        vm.deal(v, 4);

        vm.roll(12);
        vm.recordLogs();
        f.recover(t, address(other));
        f.recover(t, address(0));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_countLogs(logs, RECOVERED_TOPIC), 2);
        assertEq(_countLogs(logs, SETTLED_TOPIC), 0, "recover never emits InvoiceSettled");

        _assertRecord(t, 60e18, 11, 11, 1);
        _assertStatus(t, InvoiceFactory.Status.Partial);
        assertEq(_pending(t), 40e18);
        assertEq(token.balanceOf(v), 40e18);
        assertEq(token.balanceOf(payee), 60e18);

        vm.roll(13);
        f.settle(t);
        _assertRecord(t, 100e18, 11, 13, 2);
    }

    /// Known exception of rule 6: a payee contract that refuses BNB cannot be sent BNB.
    function testRecoverNativeBnbToARefusingPayeeRevertsAndTheBnbStays() public {
        RejectingPayee rp = new RejectingPayee();
        Terms memory t = _terms(address(token), address(rp), 3);
        address v = f.vaultOf(t);
        vm.deal(v, 1 ether);
        vm.expectRevert(InvoiceVault.NativeTransferFailed.selector);
        f.recover(t, address(0));
        assertEq(v.balance, 1 ether);
        assertEq(v.code.length, 0);
        // tokens still reach that payee
        token.mint(v, 5);
        f.settle(t);
        assertEq(token.balanceOf(address(rp)), 5);
    }

    /// Rule 7 side effect, stated here so that nobody is surprised: recover with a worthless
    /// token is enough to put code at an invoice address. The event names that token; the
    /// record, the invoice's own funds and other assets are untouched.
    function testRecoverWithAWorthlessTokenDeploysTheCloneAndTouchesNothingElse() public {
        FakeBalanceToken junk = new FakeBalanceToken();
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        other.mint(v, 5);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.AssetRecovered(f.invoiceId(t), payee, address(junk), type(uint256).max, v);
        vm.prank(stranger);
        f.recover(t, address(junk));
        assertGt(v.code.length, 0);
        _assertRecord(t, 0, 0, 0, 0);
        assertEq(token.balanceOf(v), AMOUNT);
        assertEq(other.balanceOf(v), 5);
    }

    function testFuzzRecover(uint128 strayToken, uint96 strayBnb, uint128 own, bool nativeInvoice) public {
        strayToken = uint128(bound(strayToken, 1, type(uint128).max));
        strayBnb = uint96(bound(strayBnb, 1, type(uint96).max));
        own = uint128(bound(own, 1, type(uint96).max));
        Terms memory t = _terms(nativeInvoice ? address(0) : address(token), payee, 5);
        address v = f.vaultOf(t);
        other.mint(v, strayToken);
        if (nativeInvoice) {
            vm.deal(v, own);
        } else {
            token.mint(v, own);
            vm.deal(v, strayBnb);
        }

        vm.prank(stranger);
        assertEq(f.recover(t, address(other)), strayToken);
        assertEq(other.balanceOf(payee), strayToken);
        if (!nativeInvoice) {
            vm.prank(stranger);
            assertEq(f.recover(t, address(0)), strayBnb);
            assertEq(payee.balance, strayBnb);
        }
        _assertRecord(t, 0, 0, 0, 0);
        assertEq(_pending(t), own, "the invoice's own asset is still pending");

        assertEq(f.settle(t), own);
        assertEq(_record(t).totalPaid, own);
    }

    /// `recover` raises InvalidTerms for the same five cases as `settle`.
    function testSound_RecoverRaisesEveryInvalidTermsCase() public {
        Terms[5] memory bad = [_terms(), _terms(), _terms(), _terms(), _terms()];
        bad[0].amount = 0;
        bad[1].payee = address(0);
        bad[2].payee = address(f);
        bad[3].payee = f.vaultImplementation();
        bad[4].payee = address(token);
        for (uint256 i; i < bad.length; ++i) {
            other.mint(f.vaultOf(bad[i]), 1);
            vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
            f.recover(bad[i], address(other));
            vm.deal(f.vaultOf(bad[i]), 1);
            vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
            f.recover(bad[i], address(0));
        }
    }

    /// The event of the factory stands before the log of the asset, in `recover` as in `settle`: a reader of
    /// the transaction meets the reason first, and the event is written before any call to the asset.
    function testFactoryEventComesBeforeTheTransferLog() public {
        Terms memory t = _terms();
        address v = _fund(t, 1);
        other.mint(v, 1);

        vm.recordLogs();
        f.recover(t, address(other));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        assertEq(logs[0].emitter, address(f));
        assertEq(logs[1].emitter, address(other));

        f.settle(t);
        logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        assertEq(logs[0].emitter, address(f));
        assertEq(logs[1].emitter, address(token));
    }

    /// Known limit, rule 6: `recover` moves an ERC-20 token or native BNB. It asks for `balanceOf(address)` and
    /// calls `transfer(address,uint256)`; an ERC-721 token has no such transfer, an ERC-1155 token no such balance.
    function testKnownLimit_NftAtAnInvoiceAddressIsStuck() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        MockNft nft = new MockNft();
        MockMultiToken multi = new MockMultiToken();
        nft.mint(stranger, 77);
        vm.prank(stranger);
        nft.safeTransferFrom(stranger, v, 77); // even the safe transfer is accepted: no code there yet
        multi.mint(v, 5, 9);

        for (uint256 i; i < 2; ++i) {
            vm.expectRevert();
            f.recover(t, address(nft));
            vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
            f.recover(t, address(multi));
            if (i == 0) {
                _fund(t, 1);
                f.settle(t); // the same once the clone exists
            }
        }
        assertEq(nft.ownerOf(77), v);
        assertEq(multi.balanceOf(v, 5), 9);

        nft.mint(stranger, 78);
        vm.prank(stranger);
        vm.expectRevert(); // with the clone in place a safe transfer bounces
        nft.safeTransferFrom(stranger, v, 78);
    }
}
