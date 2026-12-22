// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {console} from "forge-std/Script.sol";
import {Common, CommittedPrediction} from "./Common.sol";
import {ReceiptData} from "./ReceiptData.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";

/// @notice Checks a deployment on chain and only then writes deployments/56.json.
/// Point it at the chain with --rpc-url. It never broadcasts.
///
///   forge script script/Pin.s.sol --rpc-url <rpc> --sig "run(bytes32)" <tx hash>
///
/// Checked on chain: the chain id is 56; the deterministic deployer is the known one; code
/// exists at the committed factory address; `vaultImplementation()` equals the committed
/// prediction; the implementation has code and its `factory()` is the factory. Checked locally:
/// this build, predicted.json and the test vectors agree. A CREATE2 address commits to the init
/// code, so code at the predicted address on chain 56 is the code of this build.
///
/// Read from the node: the receipt of the deployment transaction, which must exist, have status 1
/// and be sent to the deterministic deployer. The block written is the block of that receipt.
///
/// A node whose `web3_clientVersion` names anvil, hardhat, ganache or tenderly is a development
/// node: nothing is written there unless REHEARSAL=1 is set, and a rehearsal writes
/// deployments/rehearsal-56.json, never 56.json. The name check protects against an operator
/// mistake, not against a node that lies about itself or about the receipt.
contract Pin is CommittedPrediction {
    /// @notice Runs the code checks and returns the two addresses. Reverts on the first failure.
    function check() public view returns (address factory, address implementation) {
        _requireChain();
        (factory, implementation) = _committedPrediction();
        require(factory.code.length != 0, "no code at the factory address on this chain");
        require(
            InvoiceFactory(factory).vaultImplementation() == implementation,
            "vaultImplementation() differs from the prediction"
        );
        require(implementation.code.length != 0, "no code at the vault implementation");
        require(InvoiceVault(payable(implementation)).factory() == factory, "the implementation names another factory");
    }

    /// @param transactionHash Hash of the deployment transaction.
    function run(bytes32 transactionHash) external {
        (address factory, address implementation) = check();
        require(transactionHash != bytes32(0), "transaction hash missing");
        bool rehearsal = _rehearsalRequested();
        _requireNodeAllowed(rehearsal);
        uint256 blockNumber = _deploymentBlock(transactionHash);

        string memory path = rehearsal ? Common.REHEARSAL_PATH : Common.PINNED_PATH;
        require(!_fileExists(path), string.concat(path, " already exists; it is never overwritten"));

        // one object key per file kind: the serializer keeps the keys of an object between calls
        string memory o = rehearsal ? "rehearsal" : "pinned";
        if (rehearsal) vm.serializeBool(o, "rehearsal", true);
        vm.serializeUint(o, "chainId", Common.CHAIN_ID);
        vm.serializeAddress(o, "factory", factory);
        vm.serializeAddress(o, "vaultImplementation", implementation);
        vm.serializeBytes32(o, "transactionHash", transactionHash);
        _write(vm.serializeUint(o, "blockNumber", blockNumber), path);

        console.log("All checks passed on chain id", block.chainid);
        console.log("factory             ", factory);
        console.log("vaultImplementation ", implementation);
        console.log("deployment block    ", blockNumber);
        console.log("wrote", path);
        if (rehearsal) console.log("REHEARSAL file: it is not the pin of a deployment");
    }

    /// @dev Reverts on a development node unless a rehearsal was asked for.
    function _requireNodeAllowed(bool rehearsal) private {
        string memory client = _clientVersion();
        string memory name = vm.toLowercase(client);
        bool developmentNode = vm.contains(name, "anvil") || vm.contains(name, "hardhat")
            || vm.contains(name, "ganache") || vm.contains(name, "tenderly");
        require(
            rehearsal || !developmentNode,
            string.concat("development node (", client, "): nothing written; a rehearsal needs REHEARSAL=1")
        );
    }

    /// @dev The block of the deployment, taken from the receipt after checking it.
    function _deploymentBlock(bytes32 transactionHash) private returns (uint256) {
        ReceiptData.Receipt memory r = ReceiptData.decode(_receiptAnswer(transactionHash), transactionHash);
        require(r.status == 1, "the deployment transaction did not succeed (receipt status is not 1)");
        require(r.to == Common.CREATE2_DEPLOYER, "the transaction was not sent to the deterministic deployer");
        require(r.blockNumber != 0 && r.blockNumber <= block.number, "receipt block is zero or in the future");
        return r.blockNumber;
    }

    // ---- reads of the node and of the machine; a test harness replaces them with fixed answers

    /// @dev Raw return data of `vm.rpc("eth_getTransactionReceipt", ...)`, see ReceiptData.
    function _receiptAnswer(bytes32 transactionHash) internal virtual returns (bytes memory) {
        string memory params = string.concat('["', vm.toString(transactionHash), '"]');
        // The declared `returns (bytes)` of vm.rpc would cut the answer for a JSON object.
        (bool ok, bytes memory answer) =
            address(vm).call(abi.encodeWithSignature("rpc(string,string)", "eth_getTransactionReceipt", params));
        require(ok, "eth_getTransactionReceipt failed");
        return answer;
    }

    function _clientVersion() internal virtual returns (string memory) {
        return string(vm.rpc("web3_clientVersion", "[]"));
    }

    function _rehearsalRequested() internal view virtual returns (bool) {
        return keccak256(bytes(vm.envOr("REHEARSAL", string("")))) == keccak256("1");
    }

    function _fileExists(string memory path) internal view virtual returns (bool) {
        return vm.exists(path);
    }

    function _write(string memory json, string memory path) internal virtual {
        vm.writeJson(json, path);
    }
}
