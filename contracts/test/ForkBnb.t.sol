// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test, Vm, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Common} from "../script/Common.sol";
import {GasProbe, GasBurnToken} from "./Mocks.sol";

interface IMulticall3 {
    struct Call3 {
        address target;
        bool allowFailure;
        bytes callData;
    }

    struct Result {
        bool success;
        bytes returnData;
    }

    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory returnData);
}

/// Fork tests against BNB Chain mainnet (latest block, public node): the real USDT contract and
/// the real Multicall3. Skipped when SKIP_FORK=1.
contract ForkBnbTest is Test {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    IMulticall3 constant MULTICALL3 = IMulticall3(0xcA11bde05977b3631167028862bE2a173976CA11);
    string constant RPC = "https://bsc-dataseed.bnbchain.org";
    /// The most gas of one transaction on BNB Chain mainnet since 2026-04-28 (BEP-652).
    uint256 constant TX_GAS_CAP = 2 ** 24;

    InvoiceFactory f;
    address payee = makeAddr("payee");
    address payer = makeAddr("payer");
    address relayer = makeAddr("relayer");

    function setUp() public {
        if (keccak256(bytes(vm.envOr("SKIP_FORK", string("")))) == keccak256("1")) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(RPC);
        require(block.chainid == 56, "not BNB Chain mainnet");
        f = new InvoiceFactory();
    }

    function _terms(address to, uint256 amount, uint256 n) internal view returns (Terms memory) {
        return Terms({
            token: USDT,
            payee: to,
            amount: amount,
            expiry: uint64(block.timestamp + 2 hours),
            refHash: keccak256(abi.encodePacked(bytes32(n), bytes("order 42")))
        });
    }

    /// A real USDT transfer from the payer to an invoice address.
    function _pay(address v, uint256 amount) internal {
        deal(USDT, payer, amount);
        vm.prank(payer);
        (bool ok, bytes memory ret) = USDT.call(abi.encodeCall(IERC20.transfer, (v, amount)));
        assertTrue(ok && (ret.length == 0 || abi.decode(ret, (bool))), "USDT transfer to the invoice address");
    }

    function _usdt(address who) internal view returns (uint256) {
        return IERC20(USDT).balanceOf(who);
    }

    function testRealUsdtToCounterfactualAddress() public {
        assertEq(_usdt(payee), 0);
        Terms memory t = _terms(payee, 25e18, 7);
        address v = f.vaultOf(t);
        assertEq(v.code.length, 0, "counterfactual: no code yet");

        _pay(v, 30e18);
        assertEq(_usdt(v), 30e18);
        assertEq(v.code.length, 0, "still no code");

        (InvoiceFactory.Status s0, uint256 paid0, uint256 pending0) = f.statusOf(t);
        assertEq(uint8(s0), uint8(InvoiceFactory.Status.None));
        assertEq(paid0, 0);
        assertEq(pending0, 30e18);

        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t), payee, USDT, 25e18, 30e18, 30e18, InvoiceFactory.Status.Overpaid, t.expiry, t.refHash, v, 0
        );
        vm.prank(relayer);
        uint256 swept = f.settle(t);

        assertEq(swept, 30e18);
        assertEq(_usdt(payee), 30e18, "payee balance change");
        assertEq(_usdt(v), 0);
        assertEq(_usdt(relayer), 0);
        assertGt(v.code.length, 0, "clone deployed by settle");
        (uint256 total, uint64 first, uint64 last, uint64 n) = f.invoices(f.invoiceId(t));
        assertEq(total, 30e18);
        assertEq(first, block.number);
        assertEq(last, block.number);
        assertEq(n, 1);
    }

    function testRealUsdtPartialThenTopUp() public {
        Terms memory t = _terms(payee, 100e18, 8);
        address v = f.vaultOf(t);
        uint256 b0 = block.number;
        _pay(v, 60e18);
        f.settle(t);
        vm.roll(b0 + 10);
        _pay(v, 40e18);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.InvoiceSettled(
            f.invoiceId(t),
            payee,
            USDT,
            100e18,
            40e18,
            100e18,
            InvoiceFactory.Status.Paid,
            t.expiry,
            t.refHash,
            v,
            uint64(b0)
        );
        f.settle(t);
        (InvoiceFactory.Status s, uint256 total, uint256 pending) = f.statusOf(t);
        assertEq(uint8(s), uint8(InvoiceFactory.Status.Paid));
        assertEq(total, 100e18);
        assertEq(pending, 0);
        assertEq(_usdt(payee), 100e18);
        (, uint64 first, uint64 last, uint64 n) = f.invoices(f.invoiceId(t));
        assertEq(first, b0);
        assertEq(last, b0 + 10);
        assertEq(n, 2);
    }

    /// Real USDT sent by mistake to a native BNB invoice address is recovered to the payee.
    function testRealUsdtRecoveredFromANativeInvoiceAddress() public {
        Terms memory t = _terms(payee, 1 ether, 9);
        t.token = address(0);
        address v = f.vaultOf(t);
        _pay(v, 12e18);
        vm.expectEmit(true, true, true, true, address(f));
        emit InvoiceFactory.AssetRecovered(f.invoiceId(t), payee, USDT, 12e18, v);
        vm.prank(relayer);
        assertEq(f.recover(t, USDT), 12e18);
        assertEq(_usdt(payee), 12e18);
        assertEq(_usdt(v), 0);
        (uint256 total,,, uint64 n) = f.invoices(f.invoiceId(t));
        assertEq(total, 0);
        assertEq(n, 0);
    }

    function testDeterministicDeployerAndMulticall3ExistAndFactoryLandsAtThePrediction() public {
        assertEq(keccak256(Common.CREATE2_DEPLOYER.code), keccak256(Common.CREATE2_DEPLOYER_CODE), "deployer code");
        assertEq(address(MULTICALL3).code.length, 3808, "Multicall3 code");
        address predicted = vm.parseJsonAddress(vm.readFile(Common.PREDICTED_PATH), ".factory");
        assertEq(Common.factoryAddress(), predicted);
        if (predicted.code.length == 0) {
            (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
            assertTrue(ok);
        }
        assertGt(predicted.code.length, 0);
        address impl = InvoiceFactory(predicted).vaultImplementation();
        assertEq(impl, Common.vaultImplementationAddress(predicted));
        assertEq(InvoiceVault(payable(impl)).factory(), predicted);
    }

    // ---- batches through the real Multicall3 (SPEC section 5, rule 8)

    function _batch(Terms[] memory ts) internal view returns (IMulticall3.Call3[] memory calls) {
        calls = new IMulticall3.Call3[](ts.length);
        for (uint256 i; i < ts.length; ++i) {
            calls[i] = IMulticall3.Call3({
                target: address(f), allowFailure: true, callData: abi.encodeCall(InvoiceFactory.settle, (ts[i]))
            });
        }
    }

    function _three() internal returns (Terms[] memory ts) {
        ts = new Terms[](3);
        for (uint256 i; i < 3; ++i) {
            ts[i] = _terms(makeAddr(string.concat("payee", vm.toString(i))), (i + 1) * 10e18, 20 + i);
        }
    }

    /// Three invoices in one aggregate3 call, the middle one unfunded: the other two settle and
    /// the unfunded one reports failure with NothingToSettle.
    function testMulticall3BatchSettlesTheFundedInvoicesAndReportsTheUnfundedOne() public {
        Terms[] memory ts = _three();
        _pay(f.vaultOf(ts[0]), 10e18);
        _pay(f.vaultOf(ts[2]), 31e18);
        uint256 multicallBefore = _usdt(address(MULTICALL3)); // other people's USDT sits there on mainnet

        vm.prank(relayer);
        IMulticall3.Result[] memory r = MULTICALL3.aggregate3(_batch(ts));

        assertEq(r.length, 3);
        assertTrue(r[0].success);
        assertEq(abi.decode(r[0].returnData, (uint256)), 10e18);
        assertFalse(r[1].success, "the unfunded invoice reports failure");
        assertEq(bytes4(r[1].returnData), InvoiceFactory.NothingToSettle.selector);
        assertTrue(r[2].success);
        assertEq(abi.decode(r[2].returnData, (uint256)), 31e18);

        assertEq(_usdt(ts[0].payee), 10e18);
        assertEq(_usdt(ts[1].payee), 0);
        assertEq(_usdt(ts[2].payee), 31e18);
        assertEq(_usdt(address(MULTICALL3)), multicallBefore, "nothing passes through Multicall3");
        assertEq(_usdt(relayer), 0);
        assertEq(f.vaultOf(ts[1]).code.length, 0, "no clone for the failed one");
        (InvoiceFactory.Status s0,,) = f.statusOf(ts[0]);
        (InvoiceFactory.Status s1,,) = f.statusOf(ts[1]);
        (InvoiceFactory.Status s2,,) = f.statusOf(ts[2]);
        assertEq(uint8(s0), uint8(InvoiceFactory.Status.Paid));
        assertEq(uint8(s1), uint8(InvoiceFactory.Status.None));
        assertEq(uint8(s2), uint8(InvoiceFactory.Status.Overpaid));

        // later the missing payment arrives: the same batch now settles only that one
        _pay(f.vaultOf(ts[1]), 20e18);
        r = MULTICALL3.aggregate3(_batch(ts));
        assertFalse(r[0].success);
        assertTrue(r[1].success);
        assertFalse(r[2].success);
        assertEq(_usdt(ts[1].payee), 20e18);
    }

    /// Successor of the reviewer's proof of concept for finding F2 (silent skip). Multicall3 also
    /// forwards 63/64 of the remaining gas, so an under-gassed batch can leave an invoice
    /// unsettled, but never silently: at every gas budget either the whole call reverts and
    /// nothing moved, or each result flag says exactly what happened to its invoice.
    function testMulticall3ResultFlagsAreTruthfulAtAnyGasBudget() public {
        Terms[] memory ts = _three();
        for (uint256 i; i < 3; ++i) {
            _pay(f.vaultOf(ts[i]), ts[i].amount);
        }
        GasProbe probe = new GasProbe();
        bytes memory data = abi.encodeCall(IMulticall3.aggregate3, (_batch(ts)));

        uint256 snap = vm.snapshotState();
        (bool ok,, uint256 used) = probe.run(address(MULTICALL3), data, 20_000_000);
        assertTrue(ok);
        for (uint256 i; i < 3; ++i) {
            assertEq(_usdt(ts[i].payee), ts[i].amount, "with plenty of gas everything settles");
        }
        vm.revertToState(snap);
        console.log("Multicall3 batch of 3 real USDT settles, gas consumed:", used);

        uint256 partialRuns;
        for (uint256 budget = used; budget > used / 4; budget -= used / 40) {
            uint256 s2 = vm.snapshotState();
            bytes memory ret;
            (ok, ret,) = probe.run(address(MULTICALL3), data, budget);
            if (ok) {
                if (_assertFlagsMatchOutcome(ts, ret) < 3) ++partialRuns;
            } else {
                for (uint256 i; i < 3; ++i) {
                    assertEq(_usdt(ts[i].payee), 0, "a reverted batch moved nothing");
                }
            }
            vm.revertToState(s2);
        }
        console.log("gas budgets at which the batch succeeded with at least one flagged failure:", partialRuns);
    }

    function _assertFlagsMatchOutcome(Terms[] memory ts, bytes memory ret) internal view returns (uint256 settled) {
        IMulticall3.Result[] memory r = abi.decode(ret, (IMulticall3.Result[]));
        assertEq(r.length, ts.length);
        for (uint256 i; i < ts.length; ++i) {
            assertEq(_usdt(ts[i].payee), r[i].success ? ts[i].amount : 0, "flag equals outcome");
            assertEq(_usdt(f.vaultOf(ts[i])), r[i].success ? 0 : ts[i].amount, "unsettled funds stay");
            if (r[i].success) ++settled;
        }
    }

    /// Successor of the reviewer's second proof of concept for finding F2 (starvation). It still
    /// holds with Multicall3, which does not cap gas per call: an invoice whose token burns all
    /// the gas it is given leaves 1/64 of the budget for the invoices after it. A transaction with all
    /// the gas BNB Chain allows survives one such invoice in front of two honest ones, but not two of
    /// them. A batch must therefore only contain invoices of tokens the sender knows.
    function testMulticall3GasBurningInvoiceNeedsALargeBudget() public {
        GasBurnToken burner = new GasBurnToken();
        Terms[] memory ts = _three();
        ts[0].token = address(burner);
        _pay(f.vaultOf(ts[1]), ts[1].amount);
        _pay(f.vaultOf(ts[2]), ts[2].amount);

        uint256 snap = vm.snapshotState();
        _sendBatch(ts, 2_000_000);
        assertEq(_usdt(ts[1].payee) + _usdt(ts[2].payee), 0, "2,000,000 gas: the honest invoices are starved");
        vm.revertToState(snap);

        (IMulticall3.Result[] memory r, uint256 used) = _sendBatch(ts, TX_GAS_CAP);
        assertFalse(r[0].success, "the gas-burning invoice fails");
        assertTrue(r[1].success);
        assertTrue(r[2].success);
        assertEq(_usdt(ts[1].payee), ts[1].amount);
        assertEq(_usdt(ts[2].payee), ts[2].amount);
        console.log("one burner, two honest invoices, the most gas of a transaction: both settle, gas needed:", used);
        vm.revertToState(snap);

        ts[1].token = address(burner);
        _sendBatch(ts, TX_GAS_CAP);
        assertEq(_usdt(ts[2].payee), 0, "behind two burners nothing is left");
        assertEq(_usdt(f.vaultOf(ts[2])), ts[2].amount, "its money waits");
    }

    /// The app settles at most 50 invoices in one transaction (`settleBatchMax`). They fit below the cap at the
    /// highest cost too: every settle is the first one and deploys a clone, and no payee holds USDT yet.
    function testMulticall3BatchOf50FirstSettlesFitsInOneTransaction() public {
        Terms[] memory ts = new Terms[](50);
        for (uint256 i; i < ts.length; ++i) {
            ts[i] = _terms(makeAddr(string.concat("first payee", vm.toString(i))), 1.5e18, 100 + i);
            _pay(f.vaultOf(ts[i]), 1.5e18);
        }
        (IMulticall3.Result[] memory r, uint256 used) = _sendBatch(ts, TX_GAS_CAP);
        assertEq(r.length, ts.length);
        for (uint256 i; i < ts.length; ++i) {
            assertTrue(r[i].success);
            assertEq(_usdt(ts[i].payee), 1.5e18);
        }
        assertLt(used, TX_GAS_CAP / 2, "far below the cap");
        console.log("Multicall3 batch of 50 first settles of real USDT, gas the transaction needs:", used);
    }

    /// The batch as a transaction of its own (isolate mode): `gasLimit` is the limit of that transaction, with the
    /// cost of its data in it. `needed` is what it used before the refund, which is what the limit must cover.
    /// No results when the whole transaction ran out of gas.
    function _sendBatch(Terms[] memory ts, uint256 gasLimit)
        internal
        returns (IMulticall3.Result[] memory r, uint256 needed)
    {
        bytes memory data = abi.encodeCall(IMulticall3.aggregate3, (_batch(ts)));
        vm.prank(relayer);
        (bool ok, bytes memory ret) = address(MULTICALL3).call{gas: gasLimit}(data);
        Vm.Gas memory gas = vm.lastCallGas();
        needed = gas.gasTotalUsed + uint64(gas.gasRefunded);
        if (ok) r = abi.decode(ret, (IMulticall3.Result[]));
    }
}
