// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Script, console} from "forge-std/Script.sol";
import {Common} from "./Common.sol";

/// @notice Developer tool. Computes the deterministic factory and vault implementation
/// addresses of the current build, prints them and says whether they equal the committed
/// deployments/predicted.json. Never broadcasts.
///
/// It writes deployments/predicted.json only when WRITE_PREDICTION=1 is set. That is for the
/// developer who changed the contract logic on purpose, and it is not a deployment step: the
/// test vectors and every pinned address have to be regenerated with it.
contract Predict is Script {
    function run() external {
        bytes32 initCodeHash = keccak256(Common.initCode());
        address factory = Common.factoryAddress();
        address implementation = Common.vaultImplementationAddress(factory);

        console.log("factory              ", factory);
        console.log("vaultImplementation  ", implementation);
        console.log("initCodeHash         ", vm.toString(initCodeHash));
        console.log("salt                 ", vm.toString(Common.salt()));

        bool same;
        if (vm.exists(Common.PREDICTED_PATH)) {
            string memory committed = vm.readFile(Common.PREDICTED_PATH);
            same = vm.parseJsonAddress(committed, ".factory") == factory
                && vm.parseJsonAddress(committed, ".vaultImplementation") == implementation
                && vm.parseJsonBytes32(committed, ".initCodeHash") == initCodeHash
                && vm.parseJsonBytes32(committed, ".salt") == Common.salt();
        }
        console.log("equal to the committed deployments/predicted.json:", same);

        if (vm.envOr("WRITE_PREDICTION", uint256(0)) != 1) return;

        // compiler settings as recorded by the build, not typed by hand
        string memory artifact = vm.readFile("./out/InvoiceFactory.sol/InvoiceFactory.json");
        string memory c = "compiler";
        vm.serializeString(c, "solc", vm.parseJsonString(artifact, ".metadata.compiler.version"));
        vm.serializeString(c, "evmVersion", vm.parseJsonString(artifact, ".metadata.settings.evmVersion"));
        vm.serializeUint(c, "optimizerRuns", vm.parseJsonUint(artifact, ".metadata.settings.optimizer.runs"));
        vm.serializeString(c, "bytecodeHash", vm.parseJsonString(artifact, ".metadata.settings.metadata.bytecodeHash"));
        string memory cJson =
            vm.serializeBool(c, "cborMetadata", vm.parseJsonBool(artifact, ".metadata.settings.metadata.appendCBOR"));

        string memory o = "predicted";
        vm.serializeUint(o, "chainId", Common.CHAIN_ID);
        vm.serializeAddress(o, "deployer", Common.CREATE2_DEPLOYER);
        vm.serializeString(o, "saltText", Common.SALT_TEXT);
        vm.serializeBytes32(o, "salt", Common.salt());
        vm.serializeBytes32(o, "initCodeHash", initCodeHash);
        vm.serializeAddress(o, "factory", factory);
        vm.serializeAddress(o, "vaultImplementation", implementation);
        vm.writeJson(vm.serializeString(o, "compiler", cJson), Common.PREDICTED_PATH);
        console.log("wrote", Common.PREDICTED_PATH);
    }
}
