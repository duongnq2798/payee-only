// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";
import {OpenPayee} from "./Mocks.sol";

/// Identifiers, payment amounts, the settlement record, events, access and invalid terms.
contract InvoiceFactoryTest is Base {
    // ---- constructor and identifiers

    function testConstructorDeploysImplementationBoundToFactory() public view {
        address impl = f.vaultImplementation();
        assertGt(impl.code.length, 0);
        assertEq(InvoiceVault(payable(impl)).factory(), address(f));
    }

    function testInvoiceIdFormula() public view {
        Terms memory t = _terms();
        bytes32 expected =
            keccak256(abi.encode(block.chainid, address(f), t.token, t.payee, t.amount, t.expiry, t.refHash));
        assertEq(f.invoiceId(t), expected);
    }

    function testInvoiceIdCoversEveryField() public view {
        Terms memory t = _terms();
        bytes32 base = f.invoiceId(t);

        Terms memory a = _terms();
        a.token = address(1);
        assertTrue(f.invoiceId(a) != base, "token");
        a = _terms();
        a.payee = stranger;
        assertTrue(f.invoiceId(a) != base, "payee");
        a = _terms();
        a.amount += 1;
        assertTrue(f.invoiceId(a) != base, "amount");
        a = _terms();
        a.expiry += 1;
        assertTrue(f.invoiceId(a) != base, "expiry");
        a = _terms();
        a.refHash = bytes32(uint256(1));
        assertTrue(f.invoiceId(a) != base, "refHash");
    }

    /// The same terms on another chain or behind another factory give another id and address.
    function testIdAndAddressAreBoundToChainAndFactory() public {
        Terms memory t = _terms();
        bytes32 id = f.invoiceId(t);
        address v = f.vaultOf(t);
        uint256 chain = block.chainid;
        vm.chainId(204);
        assertTrue(f.invoiceId(t) != id, "chain id in the id");
        assertTrue(f.vaultOf(t) != v, "chain id in the address");
        vm.chainId(chain);
        InvoiceFactory g = new InvoiceFactory();
        assertTrue(g.invoiceId(t) != id, "factory in the id");
        assertTrue(g.vaultOf(t) != v, "factory in the address");
    }

    function testPredictedAddressEqualsDeployedClone() public {
        Terms memory t = _terms();
        address predicted = f.vaultOf(t);
        assertEq(predicted.code.length, 0);
        assertEq(predicted, Clones.predictDeterministicAddress(f.vaultImplementation(), f.invoiceId(t), address(f)));
        token.mint(predicted, 1);
        f.settle(t);
        assertGt(predicted.code.length, 0);
        assertEq(InvoiceVault(payable(predicted)).factory(), address(f));
        // EIP-1167 runtime code with the implementation embedded
        bytes memory expectedCode =
            abi.encodePacked(hex"363d3d373d3d3d363d73", f.vaultImplementation(), hex"5af43d82803e903d91602b57fd5bf3");
        assertEq(keccak256(predicted.code), keccak256(expectedCode));
    }

    function testFuzzAnyTermsChangeChangesAddress(Terms memory a, Terms memory b) public view {
        vm.assume(keccak256(abi.encode(a)) != keccak256(abi.encode(b)));
        assertTrue(f.vaultOf(a) != f.vaultOf(b));
    }

    /// refHash = keccak256(salt ++ reference). The fixed 32-byte prefix makes the encoding
    /// injective: moving a byte from the reference into the salt position changes the hash.
    function testFuzzRefHashBoundaryIsUnambiguous(bytes32 salt, bytes calldata ref_) public pure {
        vm.assume(ref_.length > 0);
        bytes memory packed = abi.encodePacked(salt, ref_);
        assertEq(packed.length, 32 + ref_.length);
        bytes32 salt2;
        assembly {
            salt2 := mload(add(packed, 33))
        }
        bytes memory rest = new bytes(ref_.length - 1);
        for (uint256 i; i < rest.length; ++i) {
            rest[i] = packed[33 + i];
        }
        assertTrue(keccak256(abi.encodePacked(salt2, rest)) != keccak256(packed));
    }

    // ---- payment amounts and events

    function testExactPayment() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        vm.roll(77);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t),
            payee,
            address(token),
            AMOUNT,
            AMOUNT,
            AMOUNT,
            InvoiceFactory.Status.Paid,
            t.expiry,
            t.refHash,
            v,
            0
        );
        uint256 swept = f.settle(t);
        assertEq(swept, AMOUNT);
        assertEq(token.balanceOf(payee), AMOUNT);
        assertEq(token.balanceOf(v), 0);
        (InvoiceFactory.Status s, uint256 total, uint256 pending) = f.statusOf(t);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.Paid));
        assertEq(total, AMOUNT);
        assertEq(pending, 0);
        _assertRecord(t, AMOUNT, 77, 77, 1);
    }

    function testUnderPayment() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT - 1);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t),
            payee,
            address(token),
            AMOUNT,
            AMOUNT - 1,
            AMOUNT - 1,
            InvoiceFactory.Status.Partial,
            t.expiry,
            t.refHash,
            v,
            0
        );
        f.settle(t);
        _assertStatus(t, InvoiceFactory.Status.Partial);
        assertEq(token.balanceOf(payee), AMOUNT - 1);
    }

    function testOverPayment() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT + 1);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t),
            payee,
            address(token),
            AMOUNT,
            AMOUNT + 1,
            AMOUNT + 1,
            InvoiceFactory.Status.Overpaid,
            t.expiry,
            t.refHash,
            v,
            0
        );
        f.settle(t);
        assertEq(token.balanceOf(payee), AMOUNT + 1);
        _assertStatus(t, InvoiceFactory.Status.Overpaid);
    }

    function testStatusThresholdsExactlyAtBoundaries() public {
        Terms memory t = _terms();
        _fund(t, AMOUNT - 1);
        f.settle(t);
        _assertStatus(t, InvoiceFactory.Status.Partial);
        _fund(t, 1);
        f.settle(t);
        _assertStatus(t, InvoiceFactory.Status.Paid);
        _fund(t, 1);
        f.settle(t);
        _assertStatus(t, InvoiceFactory.Status.Overpaid);
    }

    function testStatusNoneBeforeAnySettleAndPendingReported() public {
        Terms memory t = _terms();
        (InvoiceFactory.Status s, uint256 total, uint256 pending) = f.statusOf(t);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.None));
        assertEq(total, 0);
        assertEq(pending, 0);
        _fund(t, 42);
        (s, total, pending) = f.statusOf(t);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.None));
        assertEq(total, 0);
        assertEq(pending, 42);
        _assertRecord(t, 0, 0, 0, 0);
    }

    function testMaxUint256Amount() public {
        Terms memory t = _terms();
        t.amount = type(uint256).max;
        _fund(t, 1);
        f.settle(t);
        _assertStatus(t, InvoiceFactory.Status.Partial);
    }

    /// Every field of the event, read back from the log instead of matched as a whole.
    function testEventContents() public {
        Terms memory t = _terms();
        t.expiry = 1_234_567_890;
        t.refHash = keccak256("the reference");
        address v = _fund(t, 3);
        vm.roll(500);
        vm.recordLogs();
        vm.prank(stranger);
        f.settle(t);
        Settled[] memory ev = _settledEvents(vm.getRecordedLogs());
        assertEq(ev.length, 1);
        assertEq(ev[0].invoiceId, f.invoiceId(t));
        assertEq(ev[0].payee, payee);
        assertEq(ev[0].token, address(token));
        assertEq(ev[0].amountDue, AMOUNT);
        assertEq(ev[0].amountSwept, 3);
        assertEq(ev[0].totalPaid, 3);
        assertEq(ev[0].status, uint8(InvoiceFactory.Status.Partial));
        assertEq(ev[0].expiry, 1_234_567_890);
        assertEq(ev[0].refHash, keccak256("the reference"));
        assertEq(ev[0].vault, v);
        assertEq(ev[0].previousSettledBlock, 0);
    }

    // ---- the settlement record and the block chain of rule 9

    function testCumulativeSettlesRecordBlocksAndCount() public {
        Terms memory t = _terms();
        bytes32 id = f.invoiceId(t);
        address v = f.vaultOf(t);

        vm.roll(1000);
        _fund(t, 30e18);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            id, payee, address(token), AMOUNT, 30e18, 30e18, InvoiceFactory.Status.Partial, t.expiry, t.refHash, v, 0
        );
        f.settle(t);
        _assertRecord(t, 30e18, 1000, 1000, 1);

        vm.roll(2000);
        _fund(t, 70e18);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            id, payee, address(token), AMOUNT, 70e18, 100e18, InvoiceFactory.Status.Paid, t.expiry, t.refHash, v, 1000
        );
        f.settle(t);
        _assertRecord(t, 100e18, 1000, 2000, 2);

        vm.roll(2500);
        _fund(t, 1);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            id,
            payee,
            address(token),
            AMOUNT,
            1,
            100e18 + 1,
            InvoiceFactory.Status.Overpaid,
            t.expiry,
            t.refHash,
            v,
            2000
        );
        f.settle(t);
        _assertRecord(t, 100e18 + 1, 1000, 2500, 3);
        assertEq(token.balanceOf(payee), 100e18 + 1);
    }

    /// A failed settle changes nothing in the record.
    function testRevertedSettleLeavesTheRecordAlone() public {
        Terms memory t = _terms();
        vm.roll(10);
        _fund(t, 5);
        f.settle(t);
        vm.roll(20);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        _assertRecord(t, 5, 10, 10, 1);
    }

    /// Rule 9: a reader that only has `invoices(id)` and the receipts of single blocks finds every
    /// settle. It starts at lastSettledBlock, takes the InvoiceSettled logs of the invoice in that
    /// block, follows previousSettledBlock, and is complete when it holds `settlements` events
    /// whose amountSwept sum to totalPaid. Two settles share block 250 here.
    function testRule9HistoryChainIsCompleteWithoutLogQueries() public {
        Terms memory t = _terms();
        Terms memory noise = _terms(address(token), stranger, 99);
        address v = f.vaultOf(t);
        uint64[5] memory blocks = [uint64(100), 250, 250, 900, 901];
        uint256[5] memory parts = [uint256(0.25 ether), 0.75 ether, 3, 1 ether, 7];

        Settled[][] memory perSettle = new Settled[][](5);
        for (uint256 i; i < 5; ++i) {
            vm.roll(blocks[i]);
            token.mint(v, parts[i]);
            _fund(noise, 1);
            vm.recordLogs();
            f.settle(noise); // another invoice settled in the same block must not confuse the reader
            f.settle(t);
            perSettle[i] = _settledEvents(vm.getRecordedLogs());
        }

        Rec memory r = _record(t);
        assertEq(r.firstSettledBlock, 100);
        assertEq(r.lastSettledBlock, 901);
        assertEq(r.settlements, 5);

        // the reader
        bytes32 id = f.invoiceId(t);
        uint256 found;
        uint256 sum;
        uint64 cursor = r.lastSettledBlock;
        uint256 hops;
        while (cursor != 0) {
            ++hops;
            uint64 next = cursor;
            for (uint256 i; i < 5; ++i) {
                if (blocks[i] != cursor) continue; // "the receipts of block `cursor`"
                for (uint256 j; j < perSettle[i].length; ++j) {
                    Settled memory e = perSettle[i][j];
                    if (e.invoiceId != id) continue;
                    ++found;
                    sum += e.amountSwept;
                    if (e.previousSettledBlock < next) next = e.previousSettledBlock;
                }
            }
            assertTrue(next < cursor, "every block on the chain holds at least one event of the invoice");
            cursor = next;
        }
        assertEq(hops, 4, "four distinct blocks");
        assertEq(found, r.settlements, "as many events as the record counts");
        assertEq(sum, r.totalPaid, "amountSwept sums to totalPaid");
        assertEq(sum, token.balanceOf(payee));
    }

    /// Summing amountSwept over the events of an id reproduces totalPaid and the payee's balance
    /// change, each event carries the committed terms, and the running total is in every event.
    function testEventsReconcileEveryOutflow() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        uint256[3] memory parts = [uint256(0.25 ether), 0.75 ether, 3];
        vm.recordLogs();
        for (uint256 i; i < parts.length; ++i) {
            vm.roll(10 + i);
            token.mint(v, parts[i]);
            f.settle(t);
        }
        Settled[] memory ev = _settledEvents(vm.getRecordedLogs());
        assertEq(ev.length, 3);
        uint256 sum;
        for (uint256 i; i < ev.length; ++i) {
            assertEq(ev[i].invoiceId, f.invoiceId(t));
            assertEq(ev[i].payee, payee);
            assertEq(ev[i].token, address(token));
            assertEq(ev[i].amountDue, t.amount);
            assertEq(ev[i].expiry, t.expiry);
            assertEq(ev[i].refHash, t.refHash);
            assertEq(ev[i].vault, v);
            assertEq(ev[i].amountSwept, parts[i]);
            assertEq(ev[i].previousSettledBlock, i == 0 ? 0 : 10 + i - 1);
            sum += ev[i].amountSwept;
            assertEq(ev[i].totalPaid, sum, "running total in every event");
        }
        assertEq(sum, token.balanceOf(payee));
        assertEq(_record(t).totalPaid, sum);
    }

    // ---- reverts and access

    function testZeroBalanceSettleRevertsAndLeavesNoCode() public {
        Terms memory t = _terms();
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        assertEq(f.vaultOf(t).code.length, 0, "no clone left behind");
        _assertRecord(t, 0, 0, 0, 0);
        // also after a first successful settle
        _fund(t, 1);
        f.settle(t);
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
    }

    function testAnyCallerCanSettleAndPayeeStillReceives() public {
        Terms memory t = _terms();
        _fund(t, AMOUNT);
        vm.prank(stranger);
        uint256 swept = f.settle(t);
        assertEq(swept, AMOUNT);
        assertEq(token.balanceOf(payee), AMOUNT);
        assertEq(token.balanceOf(stranger), 0);
        assertEq(token.balanceOf(address(f)), 0);
    }

    function testAlteredTermsCannotReachTheFunds() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        Terms[5] memory evil = [_terms(), _terms(), _terms(), _terms(), _terms()];
        evil[0].payee = stranger;
        evil[1].amount = 1;
        evil[2].expiry += 1;
        evil[3].refHash = bytes32(uint256(1));
        evil[4].token = address(other);
        for (uint256 i; i < evil.length; ++i) {
            assertTrue(f.vaultOf(evil[i]) != v, "another address");
            vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
            vm.prank(stranger);
            f.settle(evil[i]);
        }
        assertEq(token.balanceOf(stranger), 0);
        assertEq(token.balanceOf(v), AMOUNT);
        f.settle(t);
        assertEq(token.balanceOf(payee), AMOUNT);
    }

    /// A stranger who deploys the clone first (dust and a settle) does not block the real settle.
    function testDustSettleByStrangerDoesNotBlockTheRealSettle() public {
        Terms memory t = _terms();
        address v = _fund(t, 1);
        vm.prank(stranger);
        f.settle(t);
        assertGt(v.code.length, 0);
        _fund(t, AMOUNT - 1);
        f.settle(t);
        assertEq(token.balanceOf(payee), AMOUNT);
        _assertStatus(t, InvoiceFactory.Status.Paid);
        assertEq(_record(t).totalPaid, AMOUNT);
        assertEq(token.balanceOf(stranger), 0);
    }

    function testDirectSweepByNonFactoryReverts() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        f.settle(t); // deploys the clone and empties it
        token.mint(v, 5);
        vm.deal(v, 1 ether);
        assertEq(_vault(v).factory(), address(f), "a clone reads the factory through the delegatecall");
        address impl = f.vaultImplementation();
        address[3] memory callers = [stranger, payee, impl];
        for (uint256 i; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectRevert(InvoiceVault.OnlyFactory.selector);
            _vault(v).sweep(address(token), callers[i], 5);
            vm.prank(callers[i]);
            vm.expectRevert(InvoiceVault.OnlyFactory.selector);
            _vault(v).sweep(address(0), callers[i], 1 ether);
            vm.prank(callers[i]);
            vm.expectRevert(InvoiceVault.OnlyFactory.selector);
            _vault(impl).sweep(address(token), callers[i], 0);
        }
        assertEq(token.balanceOf(v), 5);
        assertEq(v.balance, 1 ether);
        // a clone never writes storage
        for (uint256 slot; slot < 4; ++slot) {
            assertEq(vm.load(v, bytes32(slot)), bytes32(0));
        }
    }

    /// The vault moves exactly the amount it is told to move, not its whole balance.
    function testSweepMovesExactlyTheAmountAsked() public {
        Terms memory t = _terms();
        address v = _fund(t, 10);
        f.settle(t);
        token.mint(v, 10);
        vm.deal(v, 10);
        vm.prank(address(f));
        _vault(v).sweep(address(token), payee, 4);
        assertEq(token.balanceOf(v), 6);
        assertEq(token.balanceOf(payee), 14);
        vm.prank(address(f));
        _vault(v).sweep(address(0), payee, 3);
        assertEq(v.balance, 7);
        assertEq(payee.balance, 3);
    }

    // ---- invalid terms, one case per test

    function _assertInvalid(Terms memory t) internal {
        vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
        f.settle(t);
        vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
        f.recover(t, address(other));
        vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
        f.recover(t, t.token);
    }

    /// Rule 1: the terms are validated before the balance is read, so an empty invoice address
    /// answers InvalidTerms and not NothingToSettle.
    function _assertInvalidUnfunded(Terms memory t) internal {
        address v = f.vaultOf(t);
        assertEq(t.token == address(0) ? v.balance : _pending(t), 0, "unfunded");
        _assertInvalid(t);
    }

    function testInvalidTermsZeroAmount() public {
        Terms memory t = _terms();
        t.amount = 0;
        _assertInvalidUnfunded(t);
        _fund(t, 1);
        other.mint(f.vaultOf(t), 1);
        _assertInvalid(t);
        assertEq(token.balanceOf(payee), 0);
    }

    function testInvalidTermsZeroPayee() public {
        Terms memory t = _terms();
        t.payee = address(0);
        _assertInvalidUnfunded(t);
        _fund(t, 1);
        other.mint(f.vaultOf(t), 1);
        _assertInvalid(t);
        // native BNB to the zero address would succeed without the check
        Terms memory n = _terms(address(0), address(0), 1);
        _assertInvalidUnfunded(n);
        vm.deal(f.vaultOf(n), 1);
        vm.expectRevert(InvoiceFactory.InvalidTerms.selector);
        f.settle(n);
        assertEq(f.vaultOf(n).balance, 1);
    }

    function testInvalidTermsPayeeIsFactory() public {
        Terms memory t = _terms(address(token), address(f), 1);
        _assertInvalidUnfunded(t);
        _fund(t, 1);
        other.mint(f.vaultOf(t), 1);
        _assertInvalid(t);
        assertEq(token.balanceOf(address(f)), 0);
        assertEq(other.balanceOf(address(f)), 0);
    }

    function testInvalidTermsPayeeIsVaultImplementation() public {
        address impl = f.vaultImplementation();
        Terms memory t = _terms(address(token), impl, 1);
        _assertInvalidUnfunded(t);
        _fund(t, 1);
        other.mint(f.vaultOf(t), 1);
        _assertInvalid(t);
        assertEq(token.balanceOf(impl), 0);
        assertEq(other.balanceOf(impl), 0);
    }

    function testInvalidTermsPayeeIsToken() public {
        Terms memory t = _terms(address(token), address(token), 1);
        _assertInvalidUnfunded(t);
        _fund(t, 1);
        other.mint(f.vaultOf(t), 1);
        _assertInvalid(t);
        assertEq(token.balanceOf(address(token)), 0);
        assertEq(other.balanceOf(address(token)), 0);
    }

    /// The views accept any terms; only settle and recover validate them.
    function testViewsDoNotValidateTerms() public view {
        Terms memory t = _terms(address(token), address(0), 1);
        t.amount = 0;
        f.invoiceId(t);
        f.vaultOf(t);
        (InvoiceFactory.Status s, uint256 total, uint256 pending) = f.statusOf(t);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.None));
        assertEq(total, 0);
        assertEq(pending, 0);
    }

    // ---- fuzz

    function testFuzzAmounts(uint256 due, uint256 sent) public {
        due = bound(due, 1, type(uint128).max);
        sent = bound(sent, 1, type(uint128).max);
        Terms memory t = _terms();
        t.amount = due;
        address v = _fund(t, sent);
        vm.prank(stranger);
        uint256 swept = f.settle(t);
        assertEq(swept, sent);
        assertEq(token.balanceOf(payee), sent);
        assertEq(token.balanceOf(v), 0);
        (InvoiceFactory.Status s, uint256 total,) = f.statusOf(t);
        assertEq(total, sent);
        InvoiceFactory.Status want = sent < due
            ? InvoiceFactory.Status.Partial
            : (sent == due ? InvoiceFactory.Status.Paid : InvoiceFactory.Status.Overpaid);
        assertEq(uint8(s), uint8(want));
        assertEq(_record(t).settlements, 1);
    }

    function testFuzzTwoPaymentsCumulative(uint128 a, uint128 b, uint128 due, uint32 gap) public {
        a = uint128(bound(a, 1, type(uint128).max));
        b = uint128(bound(b, 1, type(uint128).max));
        due = uint128(bound(due, 1, type(uint128).max));
        Terms memory t = _terms();
        t.amount = due;
        vm.roll(5);
        _fund(t, a);
        f.settle(t);
        vm.roll(5 + uint256(gap));
        _fund(t, b);
        vm.recordLogs();
        f.settle(t);
        Settled[] memory ev = _settledEvents(vm.getRecordedLogs());
        assertEq(ev[0].previousSettledBlock, 5);
        uint256 sum = uint256(a) + uint256(b);
        assertEq(ev[0].totalPaid, sum);
        (InvoiceFactory.Status s, uint256 total,) = f.statusOf(t);
        assertEq(total, sum);
        assertEq(token.balanceOf(payee), sum);
        InvoiceFactory.Status want = sum < due
            ? InvoiceFactory.Status.Partial
            : (sum == due ? InvoiceFactory.Status.Paid : InvoiceFactory.Status.Overpaid);
        assertEq(uint8(s), uint8(want));
        _assertRecord(t, sum, 5, uint64(5 + uint256(gap)), 2);
    }

    /// The own token cannot be named in `recover` through a calldata word with dirty upper bits,
    /// and dirty terms words do not reach the funds either.
    function testSound_DirtyCalldataWordsCannotSpellTheOwnTokenAnotherWay() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);

        bytes memory rec = abi.encodeCall(InvoiceFactory.recover, (t, address(token)));
        assembly {
            let p := add(add(rec, 0x20), add(4, mul(5, 32))) // the asset word
            mstore(p, or(mload(p), shl(160, 1)))
        }
        (bool ok,) = address(f).call(rec);
        assertFalse(ok, "dirty asset word");

        bytes memory set = abi.encodeCall(InvoiceFactory.settle, (t));
        assembly {
            let p := add(add(set, 0x20), add(4, 32)) // the payee word
            mstore(p, or(mload(p), shl(200, 1)))
        }
        (ok,) = address(f).call(set);
        assertFalse(ok, "dirty payee word");

        assertEq(token.balanceOf(v), AMOUNT);
        assertEq(token.balanceOf(payee), 0);
        _assertRecord(t, 0, 0, 0, 0);
    }

    /// With any gas budget a first settle either does everything or leaves nothing behind:
    /// no record, no clone, funds still at the invoice address.
    function testSound_TokenSettleIsAllOrNothingAtAnyGasBudget() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        bytes memory data = abi.encodeCall(InvoiceFactory.settle, (t));
        uint256 good;
        uint256 bad;
        for (uint256 g = 20_000; g <= 260_000; g += 1_000) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(f).call{gas: g}(data);
            if (ok) {
                ++good;
                assertEq(token.balanceOf(payee), AMOUNT);
                assertEq(token.balanceOf(v), 0);
                assertEq(_record(t).settlements, 1);
                assertGt(v.code.length, 0);
            } else {
                ++bad;
                assertEq(token.balanceOf(payee), 0);
                assertEq(token.balanceOf(v), AMOUNT);
                assertEq(_record(t).settlements, 0);
                assertEq(_record(t).totalPaid, 0);
                assertEq(v.code.length, 0, "a failed settle leaves no clone");
            }
            vm.revertToState(snap);
        }
        assertGt(good, 0, "some budgets succeed");
        assertGt(bad, 0, "some budgets fail");
    }

    // ---- rules that a later change could break without any other test noticing

    /// Rule 4: `expiry` is committed and emitted, never enforced.
    function testSettleAndRecoverWorkLongAfterTheExpiry() public {
        Terms memory t = _terms();
        address v = _fund(t, AMOUNT);
        other.mint(v, 3);
        vm.warp(uint256(t.expiry) + 365 days);
        assertEq(f.settle(t), AMOUNT);
        assertEq(f.recover(t, address(other)), 3);
        _fund(t, 1);
        assertEq(f.settle(t), 1);
        assertEq(token.balanceOf(payee), AMOUNT + 1);
        assertEq(other.balanceOf(payee), 3);
    }

    /// BNB sent along with a call would stay in the factory for good, so no function accepts it.
    function testNoFunctionAcceptsBnb() public {
        Terms memory t = _terms();
        address v = _fund(t, 2);
        other.mint(v, 2);
        vm.deal(address(this), 2);
        (bool ok,) = address(f).call{value: 1}(abi.encodeCall(f.settle, (t)));
        assertFalse(ok, "settle");
        (ok,) = address(f).call{value: 1}(abi.encodeCall(f.recover, (t, address(other))));
        assertFalse(ok, "recover");

        f.settle(t);
        vm.deal(address(f), 1);
        vm.prank(address(f));
        (ok,) = v.call{value: 1}(abi.encodeCall(InvoiceVault.sweep, (address(other), payee, 1)));
        assertFalse(ok, "sweep");
    }

    /// The blocks of the record hold more than 32 bits.
    function testBlockNumbersAbove32Bits() public {
        uint64 late = uint64(type(uint32).max) + 7;
        Terms memory t = _terms();
        _fund(t, 1);
        vm.roll(late);
        f.settle(t);
        _assertRecord(t, 1, late, late, 1);
    }

    /// Anyone can add settles with dust, so the counter must not stop or wrap at a small number.
    function testCounterGoesPast256() public {
        Terms memory t = _terms();
        for (uint256 i; i < 300; ++i) {
            _fund(t, 1);
            f.settle(t);
        }
        assertEq(_record(t).settlements, 300);
    }

    // ---- known limits, stated in the SPEC

    /// Known limit, SPEC section 5 rule 9: the history chain has no upper length, dust settles add links.
    function testKnownLimit_AStrangerSetsTheLengthOfTheHistoryChain() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        vm.roll(1_000);
        token.mint(v, AMOUNT);
        f.settle(t); // the real payment

        uint256 dust = 40;
        vm.recordLogs();
        for (uint256 i = 1; i <= dust; ++i) {
            vm.roll(1_000 + i);
            token.mint(v, 1);
            vm.prank(stranger);
            f.settle(t);
        }
        Settled[] memory ev = _settledEvents(vm.getRecordedLogs());
        assertEq(ev.length, dust);
        for (uint256 i; i < dust; ++i) {
            assertEq(ev[i].previousSettledBlock, 1_000 + i, "each event points exactly one settle back");
        }
        Rec memory r = _record(t);
        assertEq(r.settlements, dust + 1);
        assertEq(r.firstSettledBlock, 1_000);
        assertEq(r.lastSettledBlock, 1_000 + dust);
        // a reader that starts at lastSettledBlock needs dust + 1 block fetches to see the real settle
        _assertStatus(t, InvoiceFactory.Status.Overpaid);
    }

    /// Known limit, SPEC section 5 rule 9: a reader continues at the smallest previousSettledBlock of the block.
    function testKnownLimit_SecondSettleInABlockPointsAtItsOwnBlock() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        vm.roll(500);
        token.mint(v, 1);
        f.settle(t);

        vm.roll(777);
        vm.recordLogs();
        token.mint(v, 2);
        f.settle(t);
        token.mint(v, 3);
        f.settle(t);
        Settled[] memory ev = _settledEvents(vm.getRecordedLogs());
        assertEq(ev.length, 2);
        assertEq(ev[0].previousSettledBlock, 500);
        assertEq(ev[1].previousSettledBlock, 777, "the later log points at the block it is in");
        assertEq(_record(t).lastSettledBlock, 777);
    }

    /// Known limit, SPEC section 4 (chain id in the invoice id): an invoice address is valid on BNB Chain only.
    function testKnownLimit_TheSameAddressOnAnotherChainIsOutOfReach() public {
        Terms memory t = _terms();
        address vHere = f.vaultOf(t);
        vm.chainId(204);
        address vThere = f.vaultOf(t);
        assertTrue(vHere != vThere, "another chain, another invoice address");
        token.mint(vHere, AMOUNT); // a payment made on the other chain to the address of the first
        vm.expectRevert(InvoiceFactory.NothingToSettle.selector);
        f.settle(t);
        assertEq(token.balanceOf(vHere), AMOUNT);
    }

    /// Known limit: the record counts money that reached the payee, not distinct money. A payee can send the
    /// same coin to its own invoice again and again, so nobody may reward a payee for a record.
    function testKnownLimit_PayeeCanPayItself() public {
        Terms memory t = _terms();
        address v = f.vaultOf(t);
        token.mint(payee, 1e18);
        for (uint256 i; i < 100; ++i) {
            vm.prank(payee);
            token.transfer(v, 1e18);
            f.settle(t);
        }
        assertEq(_record(t).totalPaid, AMOUNT);
        _assertStatus(t, InvoiceFactory.Status.Paid);
        assertEq(token.balanceOf(payee), 1e18, "one coin made the whole record");
    }

    /// Known limit: when others can empty the payee contract, somebody can pay, settle and take the money back.
    function testKnownLimit_AnOpenPayeeContractGivesTheMoneyBack() public {
        OpenPayee open = new OpenPayee();
        Terms memory t = _terms(address(token), address(open), 3);
        token.mint(stranger, AMOUNT);
        address v = f.vaultOf(t);
        vm.startPrank(stranger);
        token.transfer(v, AMOUNT);
        f.settle(t);
        open.take(token);
        vm.stopPrank();
        _assertStatus(t, InvoiceFactory.Status.Paid);
        assertEq(token.balanceOf(stranger), AMOUNT);
    }
}
