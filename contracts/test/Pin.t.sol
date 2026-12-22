// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {Common} from "../script/Common.sol";
import {Pin} from "../script/Pin.s.sol";
import {ReceiptData} from "../script/ReceiptData.sol";

/// @dev SIMULATED node: Pin with fixed answers in place of the node reads, and nothing written to
/// disk (the file that would be written is kept in storage).
contract SimulatedNodePin is Pin {
    bytes private _answer;
    string private _client;
    bool private _rehearsal;
    bool private _exists;

    bytes32 public askedHash;
    uint256 public writes;
    string public writtenPath;
    string public writtenJson;

    function simulate(bytes calldata answer, string calldata client, bool rehearsal) external {
        _answer = answer;
        _client = client;
        _rehearsal = rehearsal;
    }

    function simulateExistingFile() external {
        _exists = true;
    }

    function _receiptAnswer(bytes32 transactionHash) internal override returns (bytes memory) {
        askedHash = transactionHash;
        return _answer;
    }

    function _clientVersion() internal view override returns (string memory) {
        return _client;
    }

    function _rehearsalRequested() internal view override returns (bool) {
        return _rehearsal;
    }

    function _fileExists(string memory) internal view override returns (bool) {
        return _exists;
    }

    function _write(string memory json, string memory path) internal override {
        ++writes;
        writtenJson = json;
        writtenPath = path;
    }
}

/// script/Pin.s.sol: the receipt checks, the development node check and the file it would write.
/// The name ends in DeploymentTest so that the README mutation check leaves it out with the other
/// tests that depend on the committed init code.
contract PinDeploymentTest is Test {
    /// The members of a BNB Chain receipt, in the order of the answer of vm.rpc (see ReceiptData).
    /// `abi.encode` of this struct has the layout of that answer. Values here are SIMULATED.
    struct SimulatedReceipt {
        bytes blockHash;
        bytes blockNumber;
        bytes contractAddress;
        bytes cumulativeGasUsed;
        bytes effectiveGasPrice;
        bytes from;
        bytes gasUsed;
        uint256[] logs;
        bytes logsBloom;
        bytes status;
        bytes to;
        bytes transactionHash;
        bytes transactionIndex;
        bytes txType;
    }

    /// The same with the two members that a blob transaction adds in front.
    struct SimulatedBlobReceipt {
        bytes blobGasPrice;
        bytes blobGasUsed;
        bytes blockHash;
        bytes blockNumber;
        bytes contractAddress;
        bytes cumulativeGasUsed;
        bytes effectiveGasPrice;
        bytes from;
        bytes gasUsed;
        uint256[] logs;
        bytes logsBloom;
        bytes status;
        bytes to;
        bytes transactionHash;
        bytes transactionIndex;
        bytes txType;
    }

    bytes32 constant HASH = keccak256("SIMULATED deployment transaction");
    uint256 constant BLOCK = 0x012345;
    string constant NODE = "Geth/v1.0.0 (SIMULATED)";

    /// Captured on 2026-12-22 from https://bsc-dataseed.bnbchain.org: the answer of vm.rpc for a
    /// plain BNB transfer on BNB Chain (not a deployment).
    bytes32 constant CAPTURED_BNB_HASH = 0x1b0681a26ecd0d917388d2bdc7fb5b4a8b276c2ab129cb03f04a96ae675de6d6;
    bytes constant CAPTURED_BNB_ANSWER = hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"00000000000000000000000000000000000000000000000000000000000001c0"
        hex"0000000000000000000000000000000000000000000000000000000000000200"
        hex"0000000000000000000000000000000000000000000000000000000000000240"
        hex"0000000000000000000000000000000000000000000000000000000000000280"
        hex"00000000000000000000000000000000000000000000000000000000000002c0"
        hex"0000000000000000000000000000000000000000000000000000000000000300"
        hex"0000000000000000000000000000000000000000000000000000000000000340"
        hex"0000000000000000000000000000000000000000000000000000000000000380"
        hex"00000000000000000000000000000000000000000000000000000000000003a0"
        hex"00000000000000000000000000000000000000000000000000000000000004c0"
        hex"0000000000000000000000000000000000000000000000000000000000000500"
        hex"0000000000000000000000000000000000000000000000000000000000000540"
        hex"0000000000000000000000000000000000000000000000000000000000000580"
        hex"00000000000000000000000000000000000000000000000000000000000005c0"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"c2d1b5ae2c7f0d3be103ecaa306991ec12e1bc7ff3ffbd5e6f8ea638334a8e68"
        hex"0000000000000000000000000000000000000000000000000000000000000004"
        hex"0864a90d00000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000003"
        hex"32c5d50000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000004"
        hex"02faf08000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000014"
        hex"b8d3e3d0fdeb8cd339712284e46a52939c6c628c000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000002"
        hex"5208000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000100"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0100000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000014"
        hex"4848489f0b2bedd788c696e2d79b6b69d7484848000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"1b0681a26ecd0d917388d2bdc7fb5b4a8b276c2ab129cb03f04a96ae675de6d6"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0300000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0000000000000000000000000000000000000000000000000000000000000000";

    /// Captured on 2026-12-22 from a local `anvil --chain-id 56`: the answer of vm.rpc for a run of
    /// script/Deploy.s.sol there. It is not a deployment on BNB Chain.
    bytes32 constant CAPTURED_ANVIL_HASH = 0x149be6154b263f3b058ba06de985b2cb2428481f6a0158db4df76c42018f2799;
    bytes constant CAPTURED_ANVIL_ANSWER = hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"00000000000000000000000000000000000000000000000000000000000001e0"
        hex"0000000000000000000000000000000000000000000000000000000000000220"
        hex"000000000000000000000000000000000000000000000000000000006b2a4d25"
        hex"0000000000000000000000000000000000000000000000000000000000000260"
        hex"00000000000000000000000000000000000000000000000000000000000002a0"
        hex"00000000000000000000000000000000000000000000000000000000000002e0"
        hex"0000000000000000000000000000000000000000000000000000000000000320"
        hex"0000000000000000000000000000000000000000000000000000000000000360"
        hex"00000000000000000000000000000000000000000000000000000000000003a0"
        hex"00000000000000000000000000000000000000000000000000000000000003c0"
        hex"00000000000000000000000000000000000000000000000000000000000004e0"
        hex"0000000000000000000000000000000000000000000000000000000000000520"
        hex"0000000000000000000000000000000000000000000000000000000000000560"
        hex"00000000000000000000000000000000000000000000000000000000000005a0"
        hex"00000000000000000000000000000000000000000000000000000000000005e0"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"75431306b5cf7ccb821374801000c1d97c4a2a3f240d078d9e373a47f0a07aea"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0100000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000003"
        hex"118ddd0000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000004"
        hex"3b9aca0100000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000014"
        hex"f39fd6e51aad88f6f4ce6ab8827279cfffb92266000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000003"
        hex"118ddd0000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000100"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0100000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000014"
        hex"4e59b44847b379578588920ca78fbf26c0b4956c000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000020"
        hex"149be6154b263f3b058ba06de985b2cb2428481f6a0158db4df76c42018f2799"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0200000000000000000000000000000000000000000000000000000000000000";

    SimulatedNodePin pin;
    address factory;
    address implementation;
    bool pinnedBefore;
    bool rehearsalBefore;

    function setUp() public {
        pin = new SimulatedNodePin();
        vm.chainId(Common.CHAIN_ID);
        vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
        (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
        assertTrue(ok, "CREATE2 deployment");
        factory = Common.factoryAddress();
        implementation = Common.vaultImplementationAddress(factory);
        vm.roll(BLOCK + 10);
        pinnedBefore = vm.exists(Common.PINNED_PATH);
        rehearsalBefore = vm.exists(Common.REHEARSAL_PATH);
    }

    function _receipt() internal pure returns (SimulatedReceipt memory r) {
        r.blockHash = abi.encodePacked(keccak256("SIMULATED block"));
        r.blockNumber = hex"012345";
        r.contractAddress = new bytes(32); // null
        r.cumulativeGasUsed = hex"118ddd";
        r.effectiveGasPrice = hex"3b9aca00";
        r.from = abi.encodePacked(address(0x1111111111111111111111111111111111111111));
        r.gasUsed = hex"118ddd";
        r.logsBloom = new bytes(256);
        r.status = hex"01";
        r.to = abi.encodePacked(Common.CREATE2_DEPLOYER);
        r.transactionHash = abi.encodePacked(HASH);
        r.transactionIndex = hex"00";
        r.txType = hex"00";
    }

    function _simulate(SimulatedReceipt memory r, string memory client, bool rehearsal) internal {
        pin.simulate(abi.encode(r), client, rehearsal);
    }

    function _assertNothingWritten() internal view {
        assertEq(pin.writes(), 0, "writes");
        _assertNoNewFile();
    }

    function _assertNoNewFile() internal view {
        assertEq(vm.exists(Common.PINNED_PATH), pinnedBefore, "56.json on disk");
        assertEq(vm.exists(Common.REHEARSAL_PATH), rehearsalBefore, "rehearsal file on disk");
    }

    function _assertRefused(bytes32 hash, string memory reason) internal {
        vm.expectRevert(bytes(reason));
        pin.run(hash);
        _assertNothingWritten();
    }

    function _assertWritten(string memory path, bytes32 hash, uint256 blockNumber) internal view {
        assertEq(pin.writes(), 1, "writes");
        assertEq(pin.writtenPath(), path, "path");
        string memory json = pin.writtenJson();
        assertEq(vm.parseJsonUint(json, ".chainId"), 56);
        assertEq(vm.parseJsonAddress(json, ".factory"), factory);
        assertEq(vm.parseJsonAddress(json, ".vaultImplementation"), implementation);
        assertEq(vm.parseJsonBytes32(json, ".transactionHash"), hash);
        assertEq(vm.parseJsonUint(json, ".blockNumber"), blockNumber);
        _assertNoNewFile();
    }

    // ---- answers captured from real nodes, replayed

    function testPinDecodesACapturedBnbChainReceipt() public pure {
        ReceiptData.Receipt memory r = ReceiptData.decode(CAPTURED_BNB_ANSWER, CAPTURED_BNB_HASH);
        assertEq(r.status, 1);
        assertEq(r.to, 0x4848489f0b2BEdd788c696e2D79b6b69D7484848);
        assertEq(r.blockNumber, 140814605);
    }

    function testPinSimulatedNodeRefusesTheCapturedBnbTransfer() public {
        vm.roll(140814605 + 10);
        pin.simulate(CAPTURED_BNB_ANSWER, NODE, false);
        _assertRefused(CAPTURED_BNB_HASH, "the transaction was not sent to the deterministic deployer");
    }

    function testPinSimulatedNodeReplaysTheCapturedAnvilReceipt() public {
        pin.simulate(CAPTURED_ANVIL_ANSWER, "anvil/v1.9.0", true);
        pin.run(CAPTURED_ANVIL_HASH);
        _assertWritten(Common.REHEARSAL_PATH, CAPTURED_ANVIL_HASH, 1);
    }

    // ---- SIMULATED receipts

    function testPinSimulatedGoodReceiptGivesThePinWithTheBlockOfTheReceipt() public {
        _simulate(_receipt(), NODE, false);
        pin.run(HASH);
        assertEq(pin.askedHash(), HASH);
        _assertWritten(Common.PINNED_PATH, HASH, BLOCK);
        assertFalse(vm.keyExistsJson(pin.writtenJson(), ".rehearsal"));
    }

    function testPinSimulatedBlobReceiptLayoutIsRead() public {
        SimulatedReceipt memory r = _receipt();
        SimulatedBlobReceipt memory b = SimulatedBlobReceipt({
            blobGasPrice: hex"01",
            blobGasUsed: hex"020000",
            blockHash: r.blockHash,
            blockNumber: r.blockNumber,
            contractAddress: r.contractAddress,
            cumulativeGasUsed: r.cumulativeGasUsed,
            effectiveGasPrice: r.effectiveGasPrice,
            from: r.from,
            gasUsed: r.gasUsed,
            logs: r.logs,
            logsBloom: r.logsBloom,
            status: r.status,
            to: r.to,
            transactionHash: r.transactionHash,
            transactionIndex: r.transactionIndex,
            txType: hex"03"
        });
        pin.simulate(abi.encode(b), NODE, false);
        pin.run(HASH);
        _assertWritten(Common.PINNED_PATH, HASH, BLOCK);
    }

    function testPinSimulatedMissingReceiptIsRefused() public {
        // the answer of vm.rpc for `null`, as observed for an unknown hash
        pin.simulate(abi.encode(new bytes(32)), NODE, false);
        _assertRefused(HASH, "no receipt for this transaction hash at this node");
    }

    function testPinSimulatedFailedTransactionIsRefused() public {
        SimulatedReceipt memory r = _receipt();
        r.status = hex"00";
        _simulate(r, NODE, false);
        _assertRefused(HASH, "the deployment transaction did not succeed (receipt status is not 1)");
    }

    function testPinSimulatedReceiptSentElsewhereIsRefused() public {
        SimulatedReceipt memory r = _receipt();
        r.to = abi.encodePacked(factory);
        _simulate(r, NODE, false);
        _assertRefused(HASH, "the transaction was not sent to the deterministic deployer");

        r.to = new bytes(32); // a contract creation has `to: null`
        _simulate(r, NODE, false);
        _assertRefused(HASH, "the transaction was not sent to the deterministic deployer");
    }

    function testPinSimulatedAnswerForAnotherHashIsRefused() public {
        _simulate(_receipt(), NODE, false);
        _assertRefused(keccak256("SIMULATED other"), "the receipt answer of the node does not have the expected layout");
    }

    function testPinSimulatedReceiptBlockZeroOrInTheFutureIsRefused() public {
        SimulatedReceipt memory r = _receipt();
        r.blockNumber = hex"00";
        _simulate(r, NODE, false);
        _assertRefused(HASH, "receipt block is zero or in the future");

        _simulate(_receipt(), NODE, false);
        vm.roll(BLOCK - 1);
        _assertRefused(HASH, "receipt block is zero or in the future");
    }

    function testPinSimulatedZeroTransactionHashIsRefused() public {
        _simulate(_receipt(), NODE, false);
        _assertRefused(bytes32(0), "transaction hash missing");
    }

    // ---- SIMULATED development nodes

    function testPinSimulatedDevelopmentNodeIsRefusedWithoutRehearsal() public {
        string[5] memory clients = [
            "anvil/v1.9.0",
            "HardhatNetwork/2.0.0/@ethereumjs/vm/8.0.0",
            "Ganache/v7.0.0/EthereumJS TestRPC/v7.0.0/ethereum-js",
            "TENDERLY/1.0",
            "something-AnViL-fork"
        ];
        for (uint256 i; i < clients.length; ++i) {
            _simulate(_receipt(), clients[i], false);
            _assertRefused(
                HASH,
                string.concat("development node (", clients[i], "): nothing written; a rehearsal needs REHEARSAL=1")
            );
        }
    }

    function testPinSimulatedDevelopmentNodeWithRehearsalGivesTheRehearsalFileOnly() public {
        _simulate(_receipt(), "anvil/v1.9.0", true);
        pin.run(HASH);
        _assertWritten(Common.REHEARSAL_PATH, HASH, BLOCK);
        assertEq(Common.REHEARSAL_PATH, "./deployments/rehearsal-56.json");
        assertTrue(vm.parseJsonBool(pin.writtenJson(), ".rehearsal"));
    }

    /// REHEARSAL=1 never produces 56.json, whatever the node calls itself.
    function testPinSimulatedRehearsalOnAnotherNodeStillGivesTheRehearsalFile() public {
        _simulate(_receipt(), NODE, true);
        pin.run(HASH);
        _assertWritten(Common.REHEARSAL_PATH, HASH, BLOCK);
        assertTrue(vm.parseJsonBool(pin.writtenJson(), ".rehearsal"));
    }

    /// A rehearsal does not skip any check.
    function testPinSimulatedRehearsalStillChecksTheReceipt() public {
        SimulatedReceipt memory r = _receipt();
        r.status = hex"00";
        _simulate(r, "anvil/v1.9.0", true);
        _assertRefused(HASH, "the deployment transaction did not succeed (receipt status is not 1)");
    }

    function testPinSimulatedExistingFileIsNeverOverwritten() public {
        pin.simulateExistingFile();
        _simulate(_receipt(), NODE, false);
        _assertRefused(HASH, "./deployments/56.json already exists; it is never overwritten");
        _simulate(_receipt(), "anvil/v1.9.0", true);
        _assertRefused(HASH, "./deployments/rehearsal-56.json already exists; it is never overwritten");
    }
}
