// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Script} from "forge-std/Script.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";

/// @dev Constants and address derivation shared by the scripts and the tests.
library Common {
    uint256 internal constant CHAIN_ID = 56;
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    /// @dev Runtime code of the deterministic CREATE2 deployer (69 bytes).
    bytes internal constant CREATE2_DEPLOYER_CODE =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    string internal constant SALT_TEXT = "invoice-factory.v1";
    string internal constant PREDICTED_PATH = "./deployments/predicted.json";
    string internal constant VECTORS_PATH = "./test-vectors/invoices.json";
    string internal constant PINNED_PATH = "./deployments/56.json";
    string internal constant REHEARSAL_PATH = "./deployments/rehearsal-56.json";

    function salt() internal pure returns (bytes32) {
        return keccak256(bytes(SALT_TEXT));
    }

    function initCode() internal pure returns (bytes memory) {
        return type(InvoiceFactory).creationCode;
    }

    function factoryAddress() internal pure returns (address) {
        bytes32 h = keccak256(initCode());
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, salt(), h)))));
    }

    /// @dev The factory creates the implementation in its constructor, as its first contract
    /// creation (nonce 1).
    function vaultImplementationAddress(address factory) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xd6), bytes1(0x94), factory, bytes1(0x01))))));
    }
}

/// @dev Base of the deployment scripts: reads the committed prediction and refuses to go on
/// when this build, deployments/predicted.json and test-vectors/invoices.json do not all name
/// the same factory and implementation. It never writes any of them.
abstract contract CommittedPrediction is Script {
    /// @return factory The committed factory address.
    /// @return implementation The committed vault implementation address.
    function _committedPrediction() internal view returns (address factory, address implementation) {
        string memory json = vm.readFile(Common.PREDICTED_PATH);
        factory = vm.parseJsonAddress(json, ".factory");
        implementation = vm.parseJsonAddress(json, ".vaultImplementation");

        require(vm.parseJsonAddress(json, ".deployer") == Common.CREATE2_DEPLOYER, "predicted.json: other deployer");
        require(vm.parseJsonBytes32(json, ".salt") == Common.salt(), "predicted.json: other salt");
        require(
            vm.parseJsonBytes32(json, ".initCodeHash") == keccak256(Common.initCode()),
            "this build's init code differs from predicted.json"
        );
        require(Common.factoryAddress() == factory, "this build's factory address differs from predicted.json");
        require(
            Common.vaultImplementationAddress(factory) == implementation,
            "predicted.json: the implementation is not the factory's first creation"
        );

        string memory vectors = vm.readFile(Common.VECTORS_PATH);
        uint256 n;
        for (; vm.keyExistsJson(vectors, _vectorPath(n, "")); ++n) {
            require(
                vm.parseJsonAddress(vectors, _vectorPath(n, ".factory")) == factory,
                "test vectors name another factory than predicted.json"
            );
            require(
                vm.parseJsonAddress(vectors, _vectorPath(n, ".vaultImplementation")) == implementation,
                "test vectors name another implementation than predicted.json"
            );
        }
        require(n != 0, "test vectors: empty");
    }

    /// @dev JSON path of a field of the test vector at `index`.
    function _vectorPath(uint256 index, string memory field) internal pure returns (string memory) {
        return string.concat("$[", vm.toString(index), "]", field);
    }

    function _requireChain() internal view {
        require(block.chainid == Common.CHAIN_ID, "wrong chain: this script only runs on chain id 56");
        require(
            keccak256(Common.CREATE2_DEPLOYER.code) == keccak256(Common.CREATE2_DEPLOYER_CODE),
            "the deterministic CREATE2 deployer is not on this chain"
        );
    }
}
