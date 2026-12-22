// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {InvoiceVault} from "../src/InvoiceVault.sol";
import {Terms} from "../src/Terms.sol";
import {Common} from "../script/Common.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Pin} from "../script/Pin.s.sol";
import {Base} from "./Base.sol";

/// The committed prediction, the test vectors and the deployment scripts (SPEC section 5, rule 11).
contract DeploymentTest is Base {
    function _json() internal view returns (string memory) {
        return vm.readFile(Common.PREDICTED_PATH);
    }

    function _predicted() internal view returns (address) {
        return vm.parseJsonAddress(_json(), ".factory");
    }

    function _chain56WithDeployer() internal {
        vm.chainId(Common.CHAIN_ID);
        vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
    }

    function _deployThroughDeployer() internal returns (InvoiceFactory d) {
        (bool ok, bytes memory ret) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
        assertTrue(ok, "CREATE2 deployment");
        d = InvoiceFactory(address(bytes20(ret)));
    }

    function testSaltIsTheSpecString() public pure {
        assertEq(Common.salt(), keccak256("invoice-factory.v1"));
        assertEq(Common.CREATE2_DEPLOYER_CODE.length, 69);
    }

    /// This build, deployments/predicted.json and test-vectors/invoices.json name one factory.
    function testBuildPredictedJsonAndVectorsAgree() public view {
        string memory json = _json();
        address predicted = _predicted();
        address impl = vm.parseJsonAddress(json, ".vaultImplementation");
        assertEq(Common.factoryAddress(), predicted, "build against predicted.json");
        assertEq(keccak256(Common.initCode()), vm.parseJsonBytes32(json, ".initCodeHash"), "init code hash");
        assertEq(Common.salt(), vm.parseJsonBytes32(json, ".salt"), "salt");
        assertEq(Common.CREATE2_DEPLOYER, vm.parseJsonAddress(json, ".deployer"), "deployer");
        assertEq(Common.vaultImplementationAddress(predicted), impl, "implementation");

        string memory vectors = vm.readFile(Common.VECTORS_PATH);
        uint256 n;
        for (; vm.keyExistsJson(vectors, _at(n)); ++n) {
            assertEq(vm.parseJsonAddress(vectors, string.concat(_at(n), ".factory")), predicted, "vector factory");
            assertEq(
                vm.parseJsonAddress(vectors, string.concat(_at(n), ".vaultImplementation")),
                impl,
                "vector implementation"
            );
        }
        assertGe(n, 8, "at least eight vectors");
    }

    function _at(uint256 i) internal pure returns (string memory) {
        return string.concat("$[", vm.toString(i), "]");
    }

    /// The init code carries no metadata hash, so comments, paths and line endings cannot move
    /// the address. (CBOR metadata would end in the solc version marker "solc" + 3 bytes + length.)
    function testBuildCarriesNoMetadataHash() public pure {
        _assertNoMetadata(type(InvoiceFactory).creationCode);
        _assertNoMetadata(type(InvoiceVault).creationCode);
    }

    function _assertNoMetadata(bytes memory code) internal pure {
        bytes memory ipfs = hex"a264697066735822";
        bytes memory solc = hex"64736f6c6343";
        assertFalse(_contains(code, ipfs), "ipfs metadata hash found");
        assertFalse(_contains(code, solc), "solc version marker found");
    }

    function _contains(bytes memory hay, bytes memory needle) internal pure returns (bool) {
        if (hay.length < needle.length) return false;
        for (uint256 i; i + needle.length <= hay.length; ++i) {
            bool same = true;
            for (uint256 j; j < needle.length; ++j) {
                if (hay[i + j] != needle[j]) {
                    same = false;
                    break;
                }
            }
            if (same) return true;
        }
        return false;
    }

    /// Deploying through the deterministic deployer lands at the prediction, whoever sends it.
    /// A second attempt cannot put other code there.
    function testDeterministicDeploymentAndRedeploy() public {
        address predicted = _predicted();
        _chain56WithDeployer();
        bytes memory payload = abi.encodePacked(Common.salt(), Common.initCode());

        vm.prank(stranger);
        (bool ok, bytes memory ret) = Common.CREATE2_DEPLOYER.call(payload);
        assertTrue(ok);
        assertEq(address(bytes20(ret)), predicted, "the deployer returns the predicted address");
        InvoiceFactory d = InvoiceFactory(predicted);
        assertEq(d.vaultImplementation(), Common.vaultImplementationAddress(predicted));
        assertEq(d.vaultImplementation(), vm.parseJsonAddress(_json(), ".vaultImplementation"));
        assertEq(InvoiceVault(payable(d.vaultImplementation())).factory(), predicted);
        bytes32 codehash = predicted.codehash;

        (ok,) = Common.CREATE2_DEPLOYER.call{gas: 3_000_000}(payload);
        assertFalse(ok, "a second CREATE2 with the same salt and code fails");
        assertEq(predicted.codehash, codehash);

        (ok, ret) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(bytes32(uint256(1)), Common.initCode()));
        assertTrue(ok);
        assertTrue(address(bytes20(ret)) != predicted, "another salt, another address");

        // the factory deployed by a stranger has no owner: funds go to the committed payee
        Terms memory t = _terms();
        token.mint(d.vaultOf(t), 1 ether);
        vm.prank(stranger);
        d.settle(t);
        assertEq(token.balanceOf(payee), 1 ether);
    }

    /// Every committed test vector is what the deployed code computes on chain id 56.
    function testVectorsMatchTheDeployedCode() public {
        _chain56WithDeployer();
        InvoiceFactory d = _deployThroughDeployer();
        string memory vectors = vm.readFile(Common.VECTORS_PATH);
        uint256 i;
        for (; vm.keyExistsJson(vectors, _at(i)); ++i) {
            string memory at = _at(i);
            assertEq(vm.parseJsonUint(vectors, string.concat(at, ".chainId")), 56);
            bytes32 salt = vm.parseJsonBytes32(vectors, string.concat(at, ".terms.salt"));
            string memory ref_ = vm.parseJsonString(vectors, string.concat(at, ".terms.reference"));
            assertLe(bytes(ref_).length, 140);
            Terms memory t = Terms({
                token: vm.parseJsonAddress(vectors, string.concat(at, ".terms.token")),
                payee: vm.parseJsonAddress(vectors, string.concat(at, ".terms.payee")),
                amount: vm.parseUint(vm.parseJsonString(vectors, string.concat(at, ".terms.amount"))),
                expiry: uint64(vm.parseJsonUint(vectors, string.concat(at, ".terms.expiry"))),
                refHash: keccak256(abi.encodePacked(salt, bytes(ref_)))
            });
            assertEq(t.refHash, vm.parseJsonBytes32(vectors, string.concat(at, ".refHash")), "refHash");
            assertEq(d.invoiceId(t), vm.parseJsonBytes32(vectors, string.concat(at, ".invoiceId")), "invoiceId");
            assertEq(d.vaultOf(t), vm.parseJsonAddress(vectors, string.concat(at, ".vault")), "invoice address");
        }
        assertGe(i, 8, "at least eight vectors");
    }

    // ---- script/Deploy.s.sol

    function testDeployScriptRefusesAnyOtherChain() public {
        Deploy script = new Deploy();
        vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
        uint256[3] memory chains = [uint256(31337), 97, 1];
        for (uint256 i; i < chains.length; ++i) {
            vm.chainId(chains[i]);
            vm.expectRevert(bytes("wrong chain: this script only runs on chain id 56"));
            script.run();
        }
        assertEq(_predicted().code.length, 0);
    }

    function testDeployScriptRefusesWithoutTheDeterministicDeployer() public {
        Deploy script = new Deploy();
        vm.chainId(Common.CHAIN_ID);
        vm.etch(Common.CREATE2_DEPLOYER, ""); // forge places the deployer in every test chain
        vm.expectRevert(bytes("the deterministic CREATE2 deployer is not on this chain"));
        script.run();
    }

    function testDeployScriptDeploysAtThePredictionThenDoesNothing() public {
        Deploy script = new Deploy();
        _chain56WithDeployer();
        address predicted = _predicted();
        assertEq(predicted.code.length, 0);
        script.run();
        assertGt(predicted.code.length, 0);
        bytes32 codehash = predicted.codehash;
        assertEq(InvoiceFactory(predicted).vaultImplementation(), vm.parseJsonAddress(_json(), ".vaultImplementation"));

        uint64 nonce = vm.getNonce(Common.CREATE2_DEPLOYER);
        script.run(); // the factory exists: no transaction, no revert
        assertEq(vm.getNonce(Common.CREATE2_DEPLOYER), nonce, "the deployer was not called again");
        assertEq(predicted.codehash, codehash);
    }

    // ---- script/Pin.s.sol check(): the code checks. The receipt and node checks are in Pin.t.sol.

    function testPinScriptRefusesAnyOtherChain() public {
        Pin pin = new Pin();
        vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
        vm.expectRevert(bytes("wrong chain: this script only runs on chain id 56"));
        pin.check();
    }

    function testPinScriptRefusesWhenTheFactoryHasNoCode() public {
        Pin pin = new Pin();
        _chain56WithDeployer();
        vm.expectRevert(bytes("no code at the factory address on this chain"));
        pin.check();
    }

    function testPinScriptRefusesAFactoryWithAnotherImplementation() public {
        Pin pin = new Pin();
        _chain56WithDeployer();
        vm.etch(_predicted(), address(f).code); // some factory code whose implementation is elsewhere
        vm.expectRevert(bytes("vaultImplementation() differs from the prediction"));
        pin.check();
    }

    function testPinScriptRefusesAnImplementationOfAnotherFactory() public {
        Pin pin = new Pin();
        _chain56WithDeployer();
        InvoiceFactory d = _deployThroughDeployer();
        vm.etch(d.vaultImplementation(), f.vaultImplementation().code); // names the test factory
        vm.expectRevert(bytes("the implementation names another factory"));
        pin.check();
    }

    function testPinScriptPassesOnARealDeployment() public {
        Pin pin = new Pin();
        _chain56WithDeployer();
        InvoiceFactory d = _deployThroughDeployer();
        bool pinnedBefore = vm.exists(Common.PINNED_PATH);
        (address factory, address implementation) = pin.check();
        assertEq(factory, address(d));
        assertEq(implementation, d.vaultImplementation());
        assertEq(vm.exists(Common.PINNED_PATH), pinnedBefore, "check() writes nothing");
    }

    /// Once deployments/56.json exists it must name the predicted factory and implementation.
    function testPinnedFileAgreesWithThePrediction() public view {
        if (!vm.exists(Common.PINNED_PATH)) return;
        string memory pinned = vm.readFile(Common.PINNED_PATH);
        assertFalse(vm.keyExistsJson(pinned, ".rehearsal"), "a rehearsal file under the name 56.json");
        assertEq(vm.parseJsonUint(pinned, ".chainId"), Common.CHAIN_ID);
        assertEq(vm.parseJsonAddress(pinned, ".factory"), _predicted());
        assertEq(
            vm.parseJsonAddress(pinned, ".vaultImplementation"), vm.parseJsonAddress(_json(), ".vaultImplementation")
        );
        assertTrue(vm.parseJsonBytes32(pinned, ".transactionHash") != bytes32(0));
        assertGt(vm.parseJsonUint(pinned, ".blockNumber"), 0);
    }
}
