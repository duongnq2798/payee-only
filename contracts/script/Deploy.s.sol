// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {console} from "forge-std/Script.sol";
import {Common, CommittedPrediction} from "./Common.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";

/// @notice Deploys the factory through the deterministic CREATE2 deployer.
/// - Runs on chain id 56 only (BNB Chain mainnet, or a local fork of it).
/// - Never writes deployments/predicted.json. It compares this build with the committed
///   prediction and with the factory address in test-vectors/invoices.json and stops on any
///   difference.
/// - Does nothing when the factory already has code at the predicted address.
/// The sender is chosen on the command line (an encrypted keystore with --account). No key is
/// read or stored here. After a real deployment run script/Pin.s.sol.
contract Deploy is CommittedPrediction {
    function run() external {
        _requireChain();
        (address factory, address implementation) = _committedPrediction();

        if (factory.code.length != 0) {
            console.log("The factory already has code at the predicted address:", factory);
            console.log("Nothing to do. No transaction was sent.");
            return;
        }

        vm.startBroadcast();
        (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
        vm.stopBroadcast();
        require(ok, "the CREATE2 call failed");

        // These two checks run in forge's simulation. The check against the chain is Pin.s.sol.
        require(factory.code.length != 0, "simulation: no code at the predicted address");
        require(InvoiceFactory(factory).vaultImplementation() == implementation, "simulation: implementation mismatch");
        console.log("factory             ", factory);
        console.log("vaultImplementation ", implementation);
        console.log("Next: run script/Pin.s.sol with the transaction hash of the deployment.");
    }
}
