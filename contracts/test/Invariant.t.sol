// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {MockToken} from "./Mocks.sol";

/// Random funding, settles, recovers, altered terms and direct sweeps over six invoices:
/// four token invoices and two native BNB invoices, each with its own payee.
contract Handler is Test {
    InvoiceFactory public f;
    MockToken public token;
    MockToken public other;
    Terms[] internal _terms;
    address[] public attackers;

    // ghosts
    uint256[] public funded; // own asset ever sent to each invoice address
    uint256[] public fundedOther; // the other token ever sent to each invoice address
    uint256[] public fundedNative; // stray native BNB ever sent to each token invoice address
    uint256[] public settledSum; // sum of what successful settles returned
    uint256[] public settledCount; // number of successful settles
    uint256[] public firstBlock;
    uint256[] public lastBlock;
    bool public recoverChangedARecord;
    bool public recoverMovedTheOwnAsset;

    constructor(InvoiceFactory f_, MockToken token_, MockToken other_) {
        f = f_;
        token = token_;
        other = other_;
        for (uint256 i; i < 6; ++i) {
            _terms.push(
                Terms({
                    token: i < 4 ? address(token_) : address(0),
                    payee: address(uint160(0xA0000 + i)),
                    amount: (i + 1) * 1e18,
                    expiry: uint64(1000 + i),
                    refHash: keccak256(abi.encode("r", i))
                })
            );
            funded.push(0);
            fundedOther.push(0);
            fundedNative.push(0);
            settledSum.push(0);
            settledCount.push(0);
            firstBlock.push(0);
            lastBlock.push(0);
        }
        for (uint256 i; i < 4; ++i) {
            attackers.push(address(uint160(0xB0000 + i)));
        }
    }

    function termsAt(uint256 i) external view returns (Terms memory) {
        return _terms[i];
    }

    function count() external view returns (uint256) {
        return _terms.length;
    }

    function _recordsDigest() internal view returns (bytes32 digest) {
        for (uint256 i; i < _terms.length; ++i) {
            (uint256 total, uint64 first, uint64 last, uint64 n) = f.invoices(f.invoiceId(_terms[i]));
            digest = keccak256(abi.encode(digest, total, first, last, n));
        }
    }

    function advance(uint8 blocks) external {
        vm.roll(block.number + blocks);
    }

    function fund(uint256 i, uint256 amount) external {
        i = bound(i, 0, _terms.length - 1);
        amount = bound(amount, 1, 1e24);
        address v = f.vaultOf(_terms[i]);
        if (_terms[i].token == address(0)) vm.deal(v, v.balance + amount);
        else token.mint(v, amount);
        funded[i] += amount;
    }

    function fundStray(uint256 i, uint256 amount, bool native) external {
        i = bound(i, 0, _terms.length - 1);
        amount = bound(amount, 1, 1e24);
        address v = f.vaultOf(_terms[i]);
        if (native && _terms[i].token != address(0)) {
            vm.deal(v, v.balance + amount);
            fundedNative[i] += amount;
        } else {
            other.mint(v, amount);
            fundedOther[i] += amount;
        }
    }

    function settle(uint256 i, uint256 who) external {
        i = bound(i, 0, _terms.length - 1);
        vm.prank(attackers[who % attackers.length]);
        try f.settle(_terms[i]) returns (uint256 swept) {
            settledSum[i] += swept;
            settledCount[i] += 1;
            if (firstBlock[i] == 0) firstBlock[i] = block.number;
            lastBlock[i] = block.number;
        } catch {}
    }

    /// kind 0: the other token; kind 1: native BNB; kind 2: the invoice's own asset (must revert).
    function recover(uint256 i, uint256 who, uint256 kind) external {
        i = bound(i, 0, _terms.length - 1);
        kind = kind % 3;
        address asset = kind == 0 ? address(other) : (kind == 1 ? address(0) : _terms[i].token);
        bytes32 before = _recordsDigest();
        vm.prank(attackers[who % attackers.length]);
        try f.recover(_terms[i], asset) {
            if (asset == _terms[i].token) recoverMovedTheOwnAsset = true;
        } catch {}
        if (_recordsDigest() != before) recoverChangedARecord = true;
    }

    /// An attacker tries every single-field alteration with settle and with recover.
    function altered(uint256 i, uint256 who, uint256 field, address newValue, uint256 newNum, bool useRecover)
        external
    {
        i = bound(i, 0, _terms.length - 1);
        address attacker = attackers[who % attackers.length];
        Terms memory t = _terms[i];
        field = field % 5;
        if (field == 0) t.token = newValue;
        if (field == 1) t.payee = attacker;
        if (field == 2) t.amount = newNum;
        if (field == 3) t.expiry = uint64(newNum);
        if (field == 4) t.refHash = bytes32(newNum);
        if (keccak256(abi.encode(t)) == keccak256(abi.encode(_terms[i]))) return; // not an alteration
        bytes32 before = _recordsDigest();
        vm.prank(attacker);
        if (useRecover) {
            try f.recover(t, newNum % 2 == 0 ? address(other) : address(0)) {} catch {}
            if (_recordsDigest() != before) recoverChangedARecord = true;
        } else {
            try f.settle(t) {} catch {}
        }
    }

    function directSweep(uint256 i, uint256 who, uint256 amount) external {
        i = bound(i, 0, _terms.length - 1);
        address v = f.vaultOf(_terms[i]);
        if (v.code.length == 0) return;
        address attacker = attackers[who % attackers.length];
        vm.startPrank(attacker);
        try InvoiceVault(payable(v)).sweep(address(token), attacker, amount) {} catch {}
        try InvoiceVault(payable(v)).sweep(address(other), attacker, amount) {} catch {}
        try InvoiceVault(payable(v)).sweep(address(0), attacker, amount) {} catch {}
        vm.stopPrank();
    }
}

contract InvoiceInvariantTest is Test {
    InvoiceFactory f;
    MockToken token;
    MockToken other;
    Handler h;

    function setUp() public {
        f = new InvoiceFactory();
        token = new MockToken();
        other = new MockToken();
        h = new Handler(f, token, other);
        targetContract(address(h));
        bytes4[] memory sels = new bytes4[](7);
        sels[0] = Handler.fund.selector;
        sels[1] = Handler.fundStray.selector;
        sels[2] = Handler.settle.selector;
        sels[3] = Handler.recover.selector;
        sels[4] = Handler.altered.selector;
        sels[5] = Handler.directSweep.selector;
        sels[6] = Handler.advance.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sels}));
    }

    function _own(Terms memory t, address who) internal view returns (uint256) {
        return t.token == address(0) ? who.balance : token.balanceOf(who);
    }

    /// Payee binding: everything ever sent to an invoice address, of any asset, is either still
    /// there or at the committed payee. Attackers, the factory and the implementation hold nothing.
    function invariant_fundsOnlyReachCommittedPayee() public view {
        for (uint256 i; i < h.count(); ++i) {
            Terms memory t = h.termsAt(i);
            address v = f.vaultOf(t);
            assertEq(_own(t, t.payee) + _own(t, v), h.funded(i), "own asset conservation");
            assertEq(other.balanceOf(t.payee) + other.balanceOf(v), h.fundedOther(i), "other token conservation");
            if (t.token != address(0)) {
                assertEq(t.payee.balance + v.balance, h.fundedNative(i), "stray BNB conservation");
            }
        }
        address impl = f.vaultImplementation();
        for (uint256 i; i < 4; ++i) {
            address a = h.attackers(i);
            assertEq(token.balanceOf(a) + other.balanceOf(a) + a.balance, 0, "attacker");
        }
        assertEq(token.balanceOf(address(f)) + other.balanceOf(address(f)) + address(f).balance, 0, "factory");
        assertEq(token.balanceOf(impl) + other.balanceOf(impl) + impl.balance, 0, "implementation");
    }

    /// Accounting: the record of an invoice is exactly what its successful settles moved, which
    /// is what the payee holds of the invoice's own asset. recover never changes any record and
    /// never moves the invoice's own asset.
    function invariant_recordEqualsWhatSettleMoved() public view {
        assertFalse(h.recoverChangedARecord(), "recover changed a record");
        assertFalse(h.recoverMovedTheOwnAsset(), "recover moved the invoice's own asset");
        for (uint256 i; i < h.count(); ++i) {
            Terms memory t = h.termsAt(i);
            (uint256 total, uint64 first, uint64 last, uint64 n) = f.invoices(f.invoiceId(t));
            assertEq(total, h.settledSum(i), "record equals the sum of the settles");
            assertEq(total, _own(t, t.payee), "record equals the payee's balance of the own asset");
            assertEq(n, h.settledCount(i), "settlements counts the settles");
            assertEq(first, h.firstBlock(i), "first block");
            assertEq(last, h.lastBlock(i), "last block");
            (InvoiceFactory.Status s, uint256 paid, uint256 pending) = f.statusOf(t);
            assertEq(paid, total);
            assertEq(pending, _own(t, f.vaultOf(t)), "pending is what waits at the invoice address");
            InvoiceFactory.Status want = total == 0
                ? InvoiceFactory.Status.None
                : (total < t.amount
                        ? InvoiceFactory.Status.Partial
                        : (total == t.amount ? InvoiceFactory.Status.Paid : InvoiceFactory.Status.Overpaid));
            assertEq(uint8(s), uint8(want), "status");
        }
    }
}
