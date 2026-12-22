// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test, Vm} from "forge-std/Test.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {MockToken} from "./Mocks.sol";

/// Shared fixture: a fresh factory, a plain token, three accounts and a few readers.
abstract contract Base is Test {
    InvoiceFactory f;
    MockToken token;
    MockToken other;
    address payee = makeAddr("payee");
    address payer = makeAddr("payer");
    address stranger = makeAddr("stranger");
    uint256 constant AMOUNT = 100e18;

    bytes32 constant SETTLED_TOPIC = keccak256(
        "InvoiceSettled(bytes32,address,address,uint256,uint256,uint256,uint8,uint64,bytes32,address,uint64)"
    );
    bytes32 constant RECOVERED_TOPIC = keccak256("AssetRecovered(bytes32,address,address,uint256,address)");

    struct Settled {
        bytes32 invoiceId;
        address payee;
        address token;
        uint256 amountDue;
        uint256 amountSwept;
        uint256 totalPaid;
        uint8 status;
        uint64 expiry;
        bytes32 refHash;
        address vault;
        uint64 previousSettledBlock;
    }

    struct Rec {
        uint256 totalPaid;
        uint64 firstSettledBlock;
        uint64 lastSettledBlock;
        uint64 settlements;
    }

    function setUp() public virtual {
        f = new InvoiceFactory();
        token = new MockToken();
        other = new MockToken();
    }

    function _terms() internal view returns (Terms memory) {
        return Terms({
            token: address(token),
            payee: payee,
            amount: AMOUNT,
            expiry: 2_000_000_000,
            refHash: keccak256("default reference")
        });
    }

    function _terms(address tok, address to, uint256 n) internal pure returns (Terms memory) {
        return Terms({token: tok, payee: to, amount: AMOUNT, expiry: 2_000_000_000, refHash: bytes32(n)});
    }

    function _fund(Terms memory t, uint256 amount) internal returns (address v) {
        v = f.vaultOf(t);
        MockToken(t.token).mint(v, amount);
    }

    function _record(Terms memory t) internal view returns (Rec memory r) {
        (r.totalPaid, r.firstSettledBlock, r.lastSettledBlock, r.settlements) = f.invoices(f.invoiceId(t));
    }

    function _status(Terms memory t) internal view returns (InvoiceFactory.Status s) {
        (s,,) = f.statusOf(t);
    }

    function _pending(Terms memory t) internal view returns (uint256 pending) {
        (,, pending) = f.statusOf(t);
    }

    function _assertRecord(Terms memory t, uint256 total, uint64 first, uint64 last, uint64 n) internal view {
        Rec memory r = _record(t);
        assertEq(r.totalPaid, total, "totalPaid");
        assertEq(r.firstSettledBlock, first, "firstSettledBlock");
        assertEq(r.lastSettledBlock, last, "lastSettledBlock");
        assertEq(r.settlements, n, "settlements");
    }

    function _assertStatus(Terms memory t, InvoiceFactory.Status want) internal view {
        assertEq(uint8(_status(t)), uint8(want), "status");
    }

    /// The InvoiceSettled events of the factory among the recorded logs, in order.
    function _settledEvents(Vm.Log[] memory logs) internal view returns (Settled[] memory out) {
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(f) && logs[i].topics[0] == SETTLED_TOPIC) ++n;
        }
        out = new Settled[](n);
        n = 0;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(f) || logs[i].topics[0] != SETTLED_TOPIC) continue;
            Settled memory e;
            e.invoiceId = logs[i].topics[1];
            e.payee = address(uint160(uint256(logs[i].topics[2])));
            e.token = address(uint160(uint256(logs[i].topics[3])));
            (e.amountDue, e.amountSwept, e.totalPaid, e.status, e.expiry, e.refHash, e.vault, e.previousSettledBlock) =
                abi.decode(logs[i].data, (uint256, uint256, uint256, uint8, uint64, bytes32, address, uint64));
            out[n++] = e;
        }
    }

    function _countLogs(Vm.Log[] memory logs, bytes32 topic0) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(f) && logs[i].topics[0] == topic0) ++n;
        }
    }

    function _reentrantCall() internal pure returns (bytes4) {
        return bytes4(keccak256("ReentrancyGuardReentrantCall()"));
    }

    function _vault(address v) internal pure returns (InvoiceVault) {
        return InvoiceVault(payable(v));
    }
}
