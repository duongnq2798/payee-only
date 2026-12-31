// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";
import {
    FeeToken,
    OverReportingToken,
    ShortAnswerToken,
    RevertingBalanceToken,
    FakeBalanceToken,
    RevertBombToken,
    FalseReturningToken,
    NoReturnToken,
    LongAnswerToken,
    ClaimToken,
    SlowToken
} from "./Mocks.sol";

/// Tokens that do not behave like a plain ERC-20.
contract TokensTest is Base {
    /// The balance reader is tolerant: an address without code answers nothing, which counts as zero.
    function testTokenWithoutCodeIsNothingToSettle() public {
        Terms memory t = _terms(makeAddr("no code"), payee, 1);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        (InvoiceFactory.Status s, uint256 total, uint256 pending) = f.statusOf(t); // the view does not revert
        assertEq(uint8(s), uint8(InvoiceFactory.Status.None));
        assertEq(total, 0);
        assertEq(pending, 0);
        assertEq(f.vaultOf(t).code.length, 0);
    }

    function testTokenAnsweringWithShortDataIsNothingToSettle() public {
        ShortAnswerToken short = new ShortAnswerToken();
        Terms memory t = _terms(address(short), payee, 2);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        assertEq(_pending(t), 0);
        assertEq(f.vaultOf(t).code.length, 0);
    }

    function testTokenWhoseBalanceCallRevertsIsNothingToSettle() public {
        RevertingBalanceToken bad = new RevertingBalanceToken();
        Terms memory t = _terms(address(bad), payee, 3);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        assertEq(_pending(t), 0);
    }

    /// The factory asks the vault for exactly the balance it read. A token that reports more
    /// than it can transfer makes the whole settle revert: no record, no event, no clone.
    function testTokenReportingMoreThanItCanTransferRevertsAndRecordsNothing() public {
        OverReportingToken over = new OverReportingToken();
        Terms memory t = _terms(address(over), payee, 4);
        address v = f.vaultOf(t);
        over.mint(v, 5);
        assertEq(_pending(t), 6);
        vm.expectRevert();
        f.settle(t);
        _assertRecord(t, 0, 0, 0, 0);
        _assertStatus(t, InvoiceFactory.Status.None);
        assertEq(v.code.length, 0);
        assertEq(over.totalSupply(), 5);
        assertEq(over.balanceOf(v), 6, "the 5 units are still at the invoice address (reported as 6)");
        assertEq(over.balanceOf(payee), 1, "the payee holds nothing (reported as 1)");
    }

    /// Finding F3, kept as it is on purpose: the record is what left the invoice address. With
    /// a token that takes a fee on transfer the record says Paid while the payee holds less.
    /// Such a token must never be put on the app's allow list.
    function testFeeOnTransferTokenRecordIsWhatLeftTheInvoiceAddress() public {
        FeeToken fee = new FeeToken();
        Terms memory t = _terms(address(fee), payee, 5);
        address v = f.vaultOf(t);
        fee.mint(v, AMOUNT);
        uint256 swept = f.settle(t);
        assertEq(swept, AMOUNT);
        assertEq(fee.balanceOf(v), 0, "everything left the invoice address");
        assertEq(_record(t).totalPaid, AMOUNT, "and that is what the record says");
        _assertStatus(t, InvoiceFactory.Status.Paid);
        assertEq(fee.balanceOf(payee), AMOUNT * 99 / 100, "the payee received 1% less");
    }

    /// The running total saturates instead of reverting, so a later settle is never locked out.
    function testTotalSaturatesInsteadOfReverting() public {
        FakeBalanceToken fake = new FakeBalanceToken();
        Terms memory t = _terms(address(fake), payee, 6);
        f.settle(t);
        f.settle(t);
        (InvoiceFactory.Status s, uint256 total,) = f.statusOf(t);
        assertEq(total, type(uint256).max);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.Overpaid));
        assertEq(_record(t).settlements, 2);
    }

    /// The maximum is final: a small amount after an overflow does not set the total back.
    function testTotalStaysAtTheMaximumWhenASmallAmountFollows() public {
        ClaimToken claim = new ClaimToken();
        Terms memory t = _terms(address(claim), payee, 9);
        claim.set(type(uint256).max - 1);
        f.settle(t);
        claim.set(5);
        for (uint256 i; i < 2; ++i) {
            f.settle(t);
            assertEq(_record(t).totalPaid, type(uint256).max);
            _assertStatus(t, InvoiceFactory.Status.Overpaid);
        }
    }

    /// Rule 10: the balance call has no gas cap, so a token that needs a lot of gas settles too.
    function testATokenWithAnExpensiveBalanceSettles() public {
        SlowToken slow = new SlowToken();
        Terms memory t = _terms(address(slow), payee, 10);
        assertEq(f.settle(t), 7);
        assertEq(_record(t).totalPaid, 7);
    }

    /// Precompiles and addresses without code cannot serve as a "token" to fake a settlement.
    function testPrecompilesAndEoasCannotActAsTokens() public {
        for (uint160 a = 1; a <= 10; ++a) {
            Terms memory t = _terms(address(a), payee, 100 + a);
            // gas capped: a precompile fed bad input can burn everything it is given
            try f.settle{gas: 300_000}(t) returns (uint256) {
                fail();
            } catch {}
            // the view is capped by the caller for the same reason (rule 10: its probe is uncapped)
            (, uint256 total,) = f.statusOf{gas: 200_000}(t);
            assertEq(total, 0);
            assertEq(_record(t).settlements, 0);
        }
    }

    /// A token that reverts with 200 kB of data costs its own settle gas and nothing else.
    function testRevertDataBombTokenOnlyHurtsItsOwnInvoice() public {
        RevertBombToken bomb = new RevertBombToken(200_000);
        Terms memory bad = _terms(address(bomb), stranger, 7);
        Terms memory good = _terms(address(token), payee, 8);
        _fund(good, AMOUNT);
        try f.settle{gas: 3_000_000}(bad) returns (uint256) {
            fail();
        } catch {}
        assertEq(_record(bad).settlements, 0);
        assertEq(f.vaultOf(bad).code.length, 0);
        f.settle(good);
        assertEq(token.balanceOf(payee), AMOUNT);
    }

    /// Rule 5 (SafeERC20): a token that answers false is a failed transfer, not a settlement.
    function testSound_TokenAnsweringFalseRevertsAndRecordsNothing() public {
        FalseReturningToken bad = new FalseReturningToken();
        Terms memory t = _terms(address(bad), payee, 31);
        address v = f.vaultOf(t);
        bad.mint(v, 5);
        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("SafeERC20FailedOperation(address)")), address(bad)));
        f.settle(t);
        _assertRecord(t, 0, 0, 0, 0);
        assertEq(v.code.length, 0);

        // the same token as a stray asset on another invoice
        Terms memory own = _terms();
        bad.mint(f.vaultOf(own), 5);
        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("SafeERC20FailedOperation(address)")), address(bad)));
        f.recover(own, address(bad));
    }

    /// Rule 5 (SafeERC20): a token whose transfer returns no data settles normally.
    function testSound_TokenReturningNoDataSettlesAndRecovers() public {
        NoReturnToken quiet = new NoReturnToken();
        Terms memory t = _terms(address(quiet), payee, 32);
        address v = f.vaultOf(t);
        quiet.mint(v, 5);
        assertEq(f.settle(t), 5);
        assertEq(quiet.balanceOf(payee), 5);
        _assertRecord(t, 5, uint64(block.number), uint64(block.number), 1);

        Terms memory own = _terms();
        quiet.mint(f.vaultOf(own), 9);
        assertEq(f.recover(own, address(quiet)), 9);
        assertEq(quiet.balanceOf(payee), 14);
        _assertRecord(own, 0, 0, 0, 0);
    }

    /// A `balanceOf` answer longer than 32 bytes is read too: the first word counts.
    function testTokenAnsweringWith64BytesSettlesTheFirstWord() public {
        LongAnswerToken long = new LongAnswerToken();
        Terms memory t = _terms(address(long), payee, 33);
        address v = f.vaultOf(t);
        long.mint(v, 5);
        (bool ok, bytes memory answer) = address(long).staticcall(abi.encodeWithSignature("balanceOf(address)", v));
        assertTrue(ok);
        assertEq(answer.length, 64, "the answer really is 64 bytes");
        assertEq(_pending(t), 5);
        assertEq(f.settle(t), 5);
        assertEq(long.held(payee), 5);
        assertEq(long.held(v), 0);
        _assertRecord(t, 5, uint64(block.number), uint64(block.number), 1);
    }
}
