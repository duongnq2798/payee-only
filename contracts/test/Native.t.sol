// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {console} from "forge-std/Test.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";
import {RejectingPayee, StipendSender, ReturnBombPayee, GasProbe} from "./Mocks.sol";

/// Native BNB invoices, including SPEC section 5, rule 7. The whole project runs with
/// `isolate = true`, so every top-level call below is its own transaction with cold accounts.
contract NativeTest is Base {
    function _native(address to, uint256 n) internal pure returns (Terms memory) {
        return _terms(address(0), to, n);
    }

    function testNativeBnbInvoice() public {
        Terms memory t = _native(payee, 1);
        address v = f.vaultOf(t);
        vm.deal(payer, 1000 ether);
        vm.prank(payer);
        (bool ok,) = v.call{value: 100 ether}(""); // an address without code accepts any transfer
        assertTrue(ok);
        assertEq(_pending(t), 100 ether);
        vm.roll(9);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t),
            payee,
            address(0),
            AMOUNT,
            100 ether,
            100 ether,
            InvoiceFactory.Status.Paid,
            t.expiry,
            t.refHash,
            v,
            0
        );
        vm.prank(stranger);
        assertEq(f.settle(t), 100 ether);
        assertEq(payee.balance, 100 ether);
        assertEq(v.balance, 0);
        assertEq(stranger.balance, 0);
        _assertRecord(t, 100 ether, 9, 9, 1);
    }

    /// A clone accepts BNB when the sender gives it enough gas, and a top-up settles.
    function testCloneAcceptsBnbAndTopUpSettles() public {
        Terms memory t = _native(payee, 2);
        address v = f.vaultOf(t);
        vm.deal(v, 60 ether);
        vm.roll(5);
        f.settle(t);
        assertGt(v.code.length, 0);

        vm.deal(payer, 40 ether);
        vm.prank(payer);
        (bool ok,) = v.call{value: 40 ether}("");
        assertTrue(ok, "a clone accepts BNB");
        assertEq(v.balance, 40 ether);
        vm.roll(6);
        f.settle(t);
        assertEq(payee.balance, 100 ether);
        _assertStatus(t, InvoiceFactory.Status.Paid);
        _assertRecord(t, 100 ether, 5, 6, 2);
    }

    /// The implementation is not an invoice address: nothing could move BNB out of it, so it
    /// refuses BNB. (The inverse of the reviewer's proof of concept for finding F6.)
    function testImplementationRefusesBnb() public {
        address impl = f.vaultImplementation();
        vm.deal(payer, 2 ether);
        vm.prank(payer);
        (bool ok, bytes memory ret) = impl.call{value: 1 ether}("");
        assertFalse(ok, "the implementation refuses BNB");
        assertEq(bytes4(ret), InvoiceVault.NotAnInvoiceAddress.selector);
        assertEq(impl.balance, 0);
        assertEq(payer.balance, 2 ether);

        vm.prank(payer);
        vm.expectRevert(InvoiceVault.NotAnInvoiceAddress.selector);
        payable(impl).transfer(1);
    }

    function testNativeSettleRevertsWhenPayeeRefusesAndRecordsNothing() public {
        RejectingPayee rp = new RejectingPayee();
        Terms memory t = _native(address(rp), 3);
        address v = f.vaultOf(t);
        vm.deal(v, 1 ether);
        vm.expectRevert(InvoiceVault.NativeTransferFailed.selector);
        f.settle(t);
        assertEq(v.balance, 1 ether);
        assertEq(v.code.length, 0);
        _assertRecord(t, 0, 0, 0, 0);
    }

    // ---- rule 7

    /// Before the first settle a native BNB invoice address has no code and a transfer with the
    /// 2300 gas stipend reaches it. After the settle the address is an EIP-1167 clone: receiving
    /// BNB runs a cold DELEGATECALL (2600 gas) plus a few opcodes, more than the stipend and more
    /// than the zero execution gas of a transaction with a 21,000 gas limit. The transfer bounces.
    function testRule7StipendTransferBouncesOnceTheCloneExists() public {
        Terms memory t = _native(payee, 4);
        address v = f.vaultOf(t);
        StipendSender sender = new StipendSender();
        GasProbe probe = new GasProbe();
        vm.deal(address(this), 10 ether);

        sender.pay{value: 0.4 ether}(payable(v));
        assertEq(v.balance, 0.4 ether, "before: the stipend transfer arrives");
        f.settle(t);
        assertGt(v.code.length, 0);

        vm.expectRevert();
        sender.pay{value: 0.6 ether}(payable(v));
        assertEq(v.balance, 0, "after: the same transfer bounces");
        assertEq(address(this).balance, 9.6 ether, "and the sender keeps the BNB");

        // zero execution gas, as in a transaction with a gas limit of exactly 21,000
        (bool ok,,) = probe.run(v, "", 0);
        assertFalse(ok, "no execution gas, no delivery");

        // lowest execution gas at which the clone accepts a transfer, each probe in its own transaction
        uint256 minGas;
        for (uint256 g = 2300; g <= 6000; g += 5) {
            (ok,,) = probe.run(v, "", g);
            if (ok) {
                minGas = g;
                break;
            }
        }
        console.log("rule 7: execution gas a deployed clone needs to accept BNB (cold):", minGas);
        assertGt(minGas, 2300, "more than the stipend");
        assertLt(minGas, 2800, "about 2,700");

        // with that much gas the BNB arrives
        (ok,,) = probe.run{value: 0.6 ether}(v, "", minGas);
        assertTrue(ok);
        assertEq(v.balance, 0.6 ether);
    }

    /// The same state reached by a stranger for the price of 1 wei, before the real payment.
    function testRule7DustSettleByStrangerPutsCodeAtTheInvoiceAddress() public {
        Terms memory t = _native(payee, 5);
        address v = f.vaultOf(t);
        vm.deal(stranger, 1);
        vm.prank(stranger);
        (bool sent,) = v.call{value: 1}("");
        assertTrue(sent);
        vm.prank(stranger);
        f.settle(t);
        assertGt(v.code.length, 0, "clone deployed by a stranger");
        _assertStatus(t, InvoiceFactory.Status.Partial);
        assertEq(_record(t).totalPaid, 1);

        StipendSender sender = new StipendSender();
        vm.deal(address(this), 1 ether);
        vm.expectRevert();
        sender.pay{value: 1 ether}(payable(v));
        assertEq(address(this).balance, 1 ether, "nothing is lost, the transfer bounces");

        // a sender that forwards enough gas still pays the invoice in full
        (bool ok,) = v.call{value: 1 ether}("");
        assertTrue(ok);
        f.settle(t);
        assertEq(payee.balance, 1 ether + 1);
    }

    // ---- measurement and fuzz

    /// What a native payee can make the settler pay by returning a large blob. The vault ignores
    /// the returned data, so only the payee's own memory cost is left. (A payee contract can
    /// always spend the gas it is given; it only affects settles of its own invoices.)
    function testMeasureReturnDataFromNativePayee() public {
        uint256[3] memory sizes = [uint256(0), 32_000, 320_000];
        uint256[3] memory used;
        for (uint256 i; i < sizes.length; ++i) {
            ReturnBombPayee p = new ReturnBombPayee(sizes[i]);
            Terms memory t = _native(address(p), 100 + i);
            vm.deal(f.vaultOf(t), 1 ether);
            f.settle(t);
            used[i] = vm.lastCallGas().gasTotalUsed;
            assertEq(address(p).balance, 1 ether);
            console.log("return data bytes / settle gas:", sizes[i], used[i]);
        }
        // 320 kB of memory in the payee costs about 225k gas; copying it once more would double that
        assertLt(used[2] - used[0], 300_000);
    }

    function testFuzzNativeAmounts(uint96 sent, uint96 due) public {
        sent = uint96(bound(sent, 1, type(uint96).max));
        due = uint96(bound(due, 1, type(uint96).max));
        Terms memory t = _native(payee, 6);
        t.amount = due;
        address v = f.vaultOf(t);
        vm.deal(v, sent);
        assertEq(f.settle(t), sent);
        assertEq(payee.balance, sent);
        assertEq(v.balance, 0);
        InvoiceFactory.Status want = sent < due
            ? InvoiceFactory.Status.Partial
            : (sent == due ? InvoiceFactory.Status.Paid : InvoiceFactory.Status.Overpaid);
        _assertStatus(t, want);
    }

    function testSound_NativeSettleIsAllOrNothingAtAnyGasBudget() public {
        Terms memory t = _terms(address(0), payee, 77);
        address v = f.vaultOf(t);
        vm.deal(v, 1 ether);
        bytes memory data = abi.encodeCall(InvoiceFactory.settle, (t));
        uint256 good;
        uint256 bad;
        for (uint256 g = 20_000; g <= 260_000; g += 1_000) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(f).call{gas: g}(data);
            if (ok) {
                ++good;
                assertEq(payee.balance, 1 ether);
                assertEq(v.balance, 0);
                assertEq(_record(t).settlements, 1);
            } else {
                ++bad;
                assertEq(payee.balance, 0);
                assertEq(v.balance, 1 ether);
                assertEq(_record(t).settlements, 0);
                assertEq(v.code.length, 0);
            }
            vm.revertToState(snap);
        }
        assertGt(good, 0);
        assertGt(bad, 0);
    }
}
