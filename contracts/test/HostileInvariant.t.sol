// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test, Vm} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {MockToken, FeeToken} from "./Mocks.sol";

/// Tries to get back into the factory, and into the vaults, for three invoices at a time.
abstract contract Intruder {
    InvoiceFactory internal _f;
    Terms[] internal _targets;
    uint256 public mode;
    uint256 public first;
    uint256 public tried; // calls made while a settle or recover was running
    uint256 public gotIn; // those that were accepted
    bool private _busy;

    function aim(InvoiceFactory f, Terms[] calldata targets) external {
        _f = f;
        for (uint256 i; i < targets.length; ++i) {
            _targets.push(targets[i]);
        }
    }

    function tune(uint256 mode_, uint256 first_) external {
        mode = mode_;
        first = first_;
    }

    function _intrude() internal {
        if (_busy) return;
        _busy = true;
        for (uint256 k; k < 3; ++k) {
            Terms memory t = _targets[(first + k) % _targets.length];
            _try(address(_f), abi.encodeCall(InvoiceFactory.settle, (t)));
            _try(address(_f), abi.encodeCall(InvoiceFactory.recover, (t, address(0))));
            address v = _f.vaultOf(t);
            if (v.code.length != 0) _try(v, abi.encodeCall(InvoiceVault.sweep, (t.token, address(this), 1)));
        }
        _busy = false;
    }

    function _try(address target, bytes memory data) private {
        ++tried;
        (bool ok,) = target.call(data);
        if (ok) ++gotIn;
    }
}

/// Token that calls back during a transfer, and in other modes refuses it, answers false, or has no
/// balance call. It moves what the sender really has: only the factory's own guard and order of steps
/// keep a call back from being counted twice.
contract CallbackToken is ERC20, Intruder {
    constructor() ERC20("Callback", "CBK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function balanceOf(address who) public view override returns (uint256) {
        require(mode != 4, "no balance today");
        return held(who);
    }

    function held(address who) public view returns (uint256) {
        return super.balanceOf(who);
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (mode == 1) _intrude();
        if (mode == 2) revert("no transfer today");
        if (mode == 3) return false;
        uint256 have = held(msg.sender);
        _transfer(msg.sender, to, amount < have ? amount : have);
        if (mode == 1) _intrude();
        return true;
    }
}

/// Payee contract that refuses BNB, calls back when it arrives, or passes half of it on to another invoice address.
contract HostilePayee is Intruder {
    mapping(address => uint256) public receivedFrom;
    mapping(address => uint256) public passedTo;

    receive() external payable {
        if (mode == 1) revert("no BNB today");
        receivedFrom[msg.sender] += msg.value;
        if (mode >= 2) _intrude();
        if (mode == 3) {
            address v = _f.vaultOf(_targets[first % _targets.length]);
            (bool ok,) = v.call{value: msg.value / 2}("");
            if (ok) passedTo[v] += msg.value / 2;
        }
    }
}

/// Runs a list of calls like Multicall3 `aggregate3` with `allowFailure`, and marks the end of each one in
/// the logs. The recorded logs hold those of failed calls too; the marks tell which ones to leave out.
contract Batcher {
    event Done(bool success);

    function run(address target, bytes[] calldata calls) external returns (bool[] memory success) {
        success = new bool[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (success[i],) = target.call(calls[i]);
            emit Done(success[i]);
        }
    }
}

/// Twelve invoices of three payees in a hostile world, and a ledger kept from logs and balances only.
/// It never reads the record to learn what the record should be.
contract HostileWorld is Test {
    struct Event {
        uint256 amountSwept;
        uint256 totalPaid;
        uint64 previousSettledBlock;
    }

    struct Rec {
        uint256 totalPaid;
        uint64 first;
        uint64 last;
        uint64 settlements;
    }

    uint256 public constant COUNT = 12;

    InvoiceFactory public f;
    MockToken public token = new MockToken();
    FeeToken public fee = new FeeToken();
    CallbackToken public callback = new CallbackToken();
    HostilePayee public hostile = new HostilePayee();
    Batcher public batcher = new Batcher();
    address public plainPayee = makeAddr("plain payee");
    address public caller = makeAddr("caller");

    Terms[] internal _terms;
    mapping(address => uint256) internal _indexOf; // invoice address => index + 1
    mapping(uint256 => mapping(uint256 => Event[])) internal _events; // invoice => block => its events
    mapping(uint256 => mapping(address => uint256)) public tokenIn; // invoice => asset => arrived
    mapping(uint256 => mapping(address => uint256)) public tokenOut; // invoice => asset => left

    uint256[COUNT] public bnbIn;
    uint256[COUNT] public eventSum;
    uint256[COUNT] public eventCount;
    Rec[COUNT] internal _before;

    bool public leftToAStranger;
    bool public recordShrank;
    bool public honestInvoiceBlocked;

    constructor(InvoiceFactory f_) {
        f = f_;
        address[4] memory assets = [address(token), address(0), address(fee), address(callback)];
        for (uint256 i; i < COUNT; ++i) {
            // 0 to 3 and 4 to 7: every asset, first for the plain payee, then for the hostile one.
            // 8, 9: a second token and a second BNB invoice of the plain payee, 10: a second BNB invoice of the
            // hostile one. 11: the payee is the invoice address 0.
            address payee = i < 4 || i == 8 || i == 9 ? plainPayee : address(hostile);
            if (i == 11) payee = f.vaultOf(_terms[0]);
            address asset = i < 8 ? assets[i % 4] : (i == 9 || i == 10 ? address(0) : address(token));
            _terms.push(Terms(asset, payee, (i + 1) * 1e18, uint64(i), keccak256(abi.encode("order", i))));
            _indexOf[f.vaultOf(_terms[i])] = i + 1;
        }
        callback.aim(f, _terms);
        hostile.aim(f, _terms);
    }

    // ---- what a test reads

    function termsAt(uint256 i) external view returns (Terms memory) {
        return _terms[i];
    }

    function eventsAt(uint256 i, uint256 blockNumber) external view returns (Event[] memory) {
        return _events[i][blockNumber];
    }

    /// Nobody but the invoice's own asset and payee can stop these, and both are well-behaved.
    function isHonest(uint256 i) public view returns (bool) {
        address asset = _terms[i].token;
        return
            asset == address(token) || asset == address(fee) || (asset == address(0) && _terms[i].payee == plainPayee);
    }

    // ---- what happens in the world

    function fund(uint256 i, uint256 amount, uint256 kind) external {
        i = bound(i, 0, COUNT - 1);
        // One time in four exactly what is due, so that Paid is reached and not only Partial and Overpaid.
        amount = kind % 4 == 0 ? _terms[i].amount : bound(amount, 1, 3e18);
        _put(i, _terms[i].token, amount);
    }

    function fundStray(uint256 i, uint256 amount, uint256 asset) external {
        _put(bound(i, 0, COUNT - 1), _asset(asset), bound(amount, 1, 3e18));
    }

    /// Mostly the next blocks, sometimes far away, also beyond 32 bits. Zero stays in the same block.
    function advance(uint256 blocks, bool far) external {
        blocks = far ? bound(blocks, 1, 2 ** 33) : bound(blocks, 0, 3);
        vm.roll(block.number + blocks);
        vm.warp(block.timestamp + blocks);
    }

    function tune(uint256 tokenMode, uint256 payeeMode, uint256 firstTarget) external {
        callback.tune(tokenMode % 5, firstTarget % COUNT);
        hostile.tune(payeeMode % 4, firstTarget % COUNT);
    }

    function settle(uint256 i) external watched {
        i = bound(i, 0, COUNT - 1);
        _run(abi.encodeCall(InvoiceFactory.settle, (_terms[i])), i, gasleft());
    }

    function settleWithLittleGas(uint256 i, uint256 gasLimit) external watched {
        i = bound(i, 0, COUNT - 1);
        _run(abi.encodeCall(InvoiceFactory.settle, (_terms[i])), COUNT, bound(gasLimit, 30_000, 260_000));
    }

    function recover(uint256 i, uint256 asset) external watched {
        i = bound(i, 0, COUNT - 1);
        _run(abi.encodeCall(InvoiceFactory.recover, (_terms[i], _asset(asset))), COUNT, gasleft());
    }

    /// Up to eight settles in one transaction, the same invoice possibly more than once.
    function settleBatch(uint256 seed, uint256 size) external watched {
        size = bound(size, 1, 8);
        bytes[] memory calls = new bytes[](size);
        uint256[] memory index = new uint256[](size);
        bool[COUNT] memory mustSettle;
        for (uint256 k; k < size; ++k) {
            index[k] = uint256(keccak256(abi.encode(seed, k))) % COUNT;
            calls[k] = abi.encodeCall(InvoiceFactory.settle, (_terms[index[k]]));
            mustSettle[index[k]] = _mustSettle(index[k]);
        }
        vm.recordLogs();
        vm.prank(caller);
        bool[] memory success = batcher.run(address(f), calls);
        _book(vm.getRecordedLogs());
        for (uint256 k; k < size; ++k) {
            if (success[k]) mustSettle[index[k]] = false;
        }
        for (uint256 i; i < COUNT; ++i) {
            if (mustSettle[i]) honestInvoiceBlocked = true;
        }
    }

    // ---- the ledger

    /// Every record before and after an action: a total, a count and a last block never go down, and the first
    /// block never changes once it is there.
    modifier watched() {
        for (uint256 i; i < COUNT; ++i) {
            _before[i] = record(i);
        }
        _;
        for (uint256 i; i < COUNT; ++i) {
            Rec memory a = _before[i];
            Rec memory b = record(i);
            if (b.totalPaid < a.totalPaid || b.settlements < a.settlements || b.last < a.last) recordShrank = true;
            if (a.settlements != 0 && a.first != b.first) recordShrank = true;
        }
    }

    function record(uint256 i) public view returns (Rec memory r) {
        (r.totalPaid, r.first, r.last, r.settlements) = f.invoices(f.invoiceId(_terms[i]));
    }

    function _mustSettle(uint256 i) internal view returns (bool) {
        if (!isHonest(i)) return false;
        (,, uint256 pending) = f.statusOf(_terms[i]);
        return pending != 0;
    }

    function _asset(uint256 n) internal view returns (address) {
        return [address(token), address(0), address(fee), address(callback)][n % 4];
    }

    function _put(uint256 i, address asset, uint256 amount) internal {
        address v = f.vaultOf(_terms[i]);
        if (asset == address(0)) {
            vm.deal(address(this), amount);
            (bool ok,) = v.call{value: amount}("");
            require(ok, "an invoice address takes BNB");
            bnbIn[i] += amount;
        } else {
            MockToken(asset).mint(v, amount);
            tokenIn[i][asset] += amount;
        }
    }

    /// One call of the factory by somebody. `i` is the invoice that has to settle if it is honest and funded.
    function _run(bytes memory data, uint256 i, uint256 gasLimit) internal {
        bool must = i < COUNT && _mustSettle(i);
        vm.recordLogs();
        vm.prank(caller);
        (bool ok,) = address(f).call{gas: gasLimit}(data);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (ok) _book(logs);
        else if (must) honestInvoiceBlocked = true;
    }

    /// Books the logs of what succeeded. Without marks everything did.
    function _book(Vm.Log[] memory logs) internal {
        uint256 start;
        for (uint256 end; end < logs.length; ++end) {
            if (logs[end].emitter != address(batcher)) continue;
            if (abi.decode(logs[end].data, (bool))) _bookPart(logs, start, end);
            start = end + 1;
        }
        _bookPart(logs, start, logs.length);
    }

    function _bookPart(Vm.Log[] memory logs, uint256 start, uint256 end) internal {
        for (uint256 k = start; k < end; ++k) {
            bytes32 topic = logs[k].topics[0];
            if (logs[k].emitter == address(f) && topic == InvoiceFactory.InvoiceSettled.selector) {
                _bookSettled(logs[k]);
            } else if (topic == IERC20.Transfer.selector) {
                _bookTransfer(logs[k]);
            }
        }
    }

    function _bookSettled(Vm.Log memory log) internal {
        (, uint256 swept, uint256 total,,,, address v, uint64 previous) =
            abi.decode(log.data, (uint256, uint256, uint256, uint8, uint64, bytes32, address, uint64));
        uint256 i = _indexOf[v] - 1;
        eventSum[i] += swept;
        ++eventCount[i];
        _events[i][block.number].push(Event(swept, total, previous));
    }

    /// Fees are burned, so a transfer of the fee token to nobody is not a payment to a stranger.
    function _bookTransfer(Vm.Log memory log) internal {
        address from = address(uint160(uint256(log.topics[1])));
        address to = address(uint160(uint256(log.topics[2])));
        uint256 amount = abi.decode(log.data, (uint256));
        if (_indexOf[to] != 0) tokenIn[_indexOf[to] - 1][log.emitter] += amount;
        if (_indexOf[from] == 0) return;
        uint256 i = _indexOf[from] - 1;
        tokenOut[i][log.emitter] += amount;
        bool burnedFee = log.emitter == address(fee) && to == address(0);
        if (to != _terms[i].payee && !burnedFee) leftToAStranger = true;
    }
}

/// The rules that must hold whatever the tokens, the payees and the callers do. A long run:
/// `FOUNDRY_PROFILE=deep forge test --match-contract HostileWorldInvariantTest`.
/// forge-config: default.invariant.runs = 32
/// forge-config: default.invariant.depth = 96
/// forge-config: deep.invariant.runs = 100
/// forge-config: deep.invariant.depth = 500
contract HostileWorldInvariantTest is Test {
    InvoiceFactory f;
    HostileWorld w;
    uint256 n;

    function setUp() public {
        f = new InvoiceFactory();
        w = new HostileWorld(f);
        n = w.COUNT();
        targetContract(address(w));
        bytes4[] memory actions = new bytes4[](8);
        actions[0] = HostileWorld.fund.selector;
        actions[1] = HostileWorld.fundStray.selector;
        actions[2] = HostileWorld.advance.selector;
        actions[3] = HostileWorld.tune.selector;
        actions[4] = HostileWorld.settle.selector;
        actions[5] = HostileWorld.settleWithLittleGas.selector;
        actions[6] = HostileWorld.recover.selector;
        actions[7] = HostileWorld.settleBatch.selector;
        targetSelector(FuzzSelector({addr: address(w), selectors: actions}));
    }

    /// Tokens: every Transfer log out of an invoice address names its payee, and the logs explain the balances.
    /// BNB leaves no log, so there what arrived and is gone must be with the payee.
    function invariant_nothingLeavesAnInvoiceAddressExceptToItsPayee() public view {
        assertFalse(w.leftToAStranger(), "a token went to somebody else");
        address[2] memory tokens = [address(w.token()), address(w.fee())];
        uint256 toPlainPayee;
        for (uint256 i; i < n; ++i) {
            address v = f.vaultOf(w.termsAt(i));
            for (uint256 k; k < 2; ++k) {
                uint256 moved = w.tokenIn(i, tokens[k]) - w.tokenOut(i, tokens[k]);
                assertEq(MockToken(tokens[k]).balanceOf(v), moved, "token balance");
            }
            assertEq(
                w.callback().held(v),
                w.tokenIn(i, address(w.callback())) - w.tokenOut(i, address(w.callback())),
                "callback token balance"
            );
            uint256 left = _bnbLeft(i);
            address payee = w.termsAt(i).payee;
            if (payee == w.plainPayee()) toPlainPayee += left;
            else if (payee == address(w.hostile())) assertEq(w.hostile().receivedFrom(v), left, "BNB, hostile payee");
        }
        assertEq(w.plainPayee().balance, toPlainPayee, "BNB, plain payee");
        address[3] memory nobody = [address(f), f.vaultImplementation(), w.caller()];
        for (uint256 k; k < 3; ++k) {
            uint256 held = w.token().balanceOf(nobody[k]) + w.fee().balanceOf(nobody[k]) + w.callback().held(nobody[k]);
            assertEq(held + nobody[k].balance, 0, "factory, implementation and caller hold nothing");
        }
    }

    /// The record is what left the invoice address in its own asset, no more and no less.
    function invariant_theRecordIsWhatLeftTheInvoiceAddress() public view {
        for (uint256 i; i < n; ++i) {
            address asset = w.termsAt(i).token;
            uint256 left = asset == address(0) ? _bnbLeft(i) : w.tokenOut(i, asset);
            assertEq(w.record(i).totalPaid, left);
        }
    }

    function invariant_recordsOnlyGrow() public view {
        assertFalse(w.recordShrank());
    }

    function invariant_totalPaidIsTheSumOfTheEvents() public view {
        for (uint256 i; i < n; ++i) {
            assertEq(w.record(i).totalPaid, w.eventSum(i), "total");
            assertEq(w.record(i).settlements, w.eventCount(i), "count");
        }
    }

    /// The reader of SPEC section 5, rule 9, without its bound of 25 blocks: from `lastSettledBlock` to the
    /// smallest `previousSettledBlock` of each block. It ends, and it has met every settle.
    function invariant_theHistoryCanAlwaysBeWalkedToTheEnd() public view {
        for (uint256 i; i < n; ++i) {
            HostileWorld.Rec memory r = w.record(i);
            uint256 found;
            uint256 sum;
            uint256 starts;
            uint256 at = r.last;
            uint256 lowest = at;
            while (at != 0) {
                HostileWorld.Event[] memory events = w.eventsAt(i, at);
                assertGt(events.length, 0, "a block of the chain without a settle");
                lowest = at;
                uint256 next = type(uint256).max;
                for (uint256 k = events.length; k > 0; --k) {
                    HostileWorld.Event memory e = events[k - 1];
                    assertEq(e.totalPaid, r.totalPaid - sum, "running total");
                    sum += e.amountSwept;
                    ++found;
                    if (e.previousSettledBlock == 0) ++starts;
                    if (e.previousSettledBlock < next) next = e.previousSettledBlock;
                }
                assertLt(next, at, "the chain goes back");
                at = next;
            }
            assertEq(found, r.settlements, "every settle was met");
            assertEq(sum, r.totalPaid, "and they make the total");
            assertEq(starts, r.settlements == 0 ? 0 : 1, "one of them is the first");
            assertEq(lowest, r.first, "in the block the record names");
        }
    }

    /// While others refuse, call back or run out of gas: a funded invoice of a well-behaved asset and payee has
    /// always settled when asked (alone or in a batch), and each of them would settle right now.
    /// What an invariant function changes is thrown away, so these settles are not part of the run.
    function invariant_oneInvoiceNeverBlocksAnother() public {
        assertFalse(w.honestInvoiceBlocked(), "a funded honest invoice did not settle");
        for (uint256 i; i < n; ++i) {
            if (!w.isHonest(i)) continue;
            Terms memory t = w.termsAt(i);
            address v = f.vaultOf(t);
            if (t.token == address(0)) vm.deal(v, v.balance + 1);
            else MockToken(t.token).mint(v, 1);
            assertGt(f.settle(t), 0);
            (,, uint256 pending) = f.statusOf(t);
            assertEq(pending, 0);
        }
    }

    function invariant_nobodyGetsInWhileASettleOrRecoverRuns() public view {
        assertEq(w.callback().gotIn(), 0, "from a token");
        assertEq(w.hostile().gotIn(), 0, "from a payee");
    }

    /// The invariants would also hold in a world where nothing happens. This walks through it once by hand: the
    /// call backs are tried, the refusals refuse, a batch goes on behind a failed item, and money moves.
    function testTheWorldIsAsHostileAsItSays() public {
        w.tune(1, 2, 3); // both call back, starting with invoice 3
        w.fund(3, 0, 0);
        w.settle(3);
        assertGt(w.callback().tried(), 0, "the token called back");
        assertEq(w.record(3).totalPaid, 4e18, "and was settled all the same");
        w.fund(5, 0, 0);
        w.settle(5);
        assertGt(w.hostile().tried(), 0, "the payee called back");
        assertEq(w.record(5).totalPaid, 6e18);

        w.tune(2, 1, 0); // the token refuses transfers, the payee refuses BNB
        w.fund(3, 0, 0);
        w.fund(5, 0, 0);
        w.settle(3);
        w.settle(5);
        assertEq(w.record(3).settlements + w.record(5).settlements, 2, "neither settled again");
        for (uint256 i; i < n; ++i) {
            w.fund(i, 0, 0);
        }
        for (uint256 seed; seed < 20; ++seed) {
            w.settleBatch(seed, 8);
        }
        for (uint256 i; i < n; ++i) {
            if (!w.isHonest(i)) continue;
            uint256 due = w.termsAt(i).amount + (i == 0 ? w.termsAt(11).amount : 0); // 11 pays into address 0
            assertEq(w.record(i).totalPaid, due, "settled in a batch with those");
        }

        w.tune(0, 3, 0); // the payee passes half of the BNB on to invoice address 0
        w.settle(5);
        assertEq(w.hostile().passedTo(f.vaultOf(w.termsAt(0))), 6e18);
        invariant_nothingLeavesAnInvoiceAddressExceptToItsPayee();
        invariant_theHistoryCanAlwaysBeWalkedToTheEnd();
    }

    /// BNB that arrived at invoice address `i` and is no longer there. Address 0 is also the payee of invoice 11.
    function _bnbLeft(uint256 i) internal view returns (uint256) {
        address v = f.vaultOf(w.termsAt(i));
        uint256 arrived = w.bnbIn(i) + w.hostile().passedTo(v);
        if (i == 0) arrived += _bnbLeft(11);
        return arrived - v.balance;
    }
}
