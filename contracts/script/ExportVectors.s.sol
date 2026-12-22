// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Script, console} from "forge-std/Script.sol";
import {Common} from "./Common.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {Terms} from "../src/Terms.sol";

/// @notice Developer tool. Writes test-vectors/invoices.json from the real contract code. Runs in a
/// local simulation only (chain id forced to 56, the deterministic deployer's code placed locally);
/// never broadcasts. Run it after script/Predict.s.sol whenever the prediction changes.
contract ExportVectors is Script {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;

    InvoiceFactory f;
    string[] private _items;

    function run() external {
        vm.chainId(Common.CHAIN_ID);
        if (Common.CREATE2_DEPLOYER.code.length == 0) vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
        (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
        require(ok, "deploy");
        address factory = Common.factoryAddress();
        f = InvoiceFactory(factory);
        address impl = f.vaultImplementation();
        require(impl == Common.vaultImplementationAddress(factory), "impl");

        address alice = 0x1111111111111111111111111111111111111111;
        address bob = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
        address carol = 0xAb8483F64d9C6d1EcF9b849Ae677dD3315835cb2;

        _add(USDT, alice, 25e18, 1798761600, "Invoice 2026-001", bytes32(uint256(1)));
        _add(USDT, bob, 1, 1798761600, "", bytes32(uint256(2)));
        _add(address(0), carol, 0.5 ether, 1798848000, "Native BNB: coffee beans", keccak256("salt-native"));
        _add(USDT, alice, type(uint256).max, type(uint64).max, "max amount", keccak256("salt-max"));
        _add(USDT, bob, 123456789012345678901234567890, 0, "zero expiry", keccak256("salt-zero-expiry"));
        _add(USDT, carol, 100e18, 1798761600, _multiByte140(), keccak256("salt-140"));
        _add(
            address(0),
            alice,
            1 ether,
            1767225600,
            unicode"Rechnung Nr. 42 — café ☕ 日本",
            bytes32(type(uint256).max)
        );
        _add(USDT, bob, 999999999999999999, 1798761600, "same terms, other salt", keccak256("salt-a"));
        _add(USDT, bob, 999999999999999999, 1798761600, "same terms, other salt", keccak256("salt-b"));
        _add(USDT, alice, 25e18, 1798761600, "Invoice 2026-001", bytes32(uint256(3)));

        string memory body = "[\n";
        for (uint256 i; i < _items.length; ++i) {
            body = string.concat(body, _items[i], i + 1 < _items.length ? ",\n" : "\n");
        }
        vm.writeFile(Common.VECTORS_PATH, string.concat(body, "]\n"));
        console.log("vectors written:", _items.length);
    }

    /// 46 x U+65E5 (3 bytes) + U+00E9 (2 bytes) = 140 bytes
    function _multiByte140() internal pure returns (string memory) {
        bytes memory out = new bytes(140);
        uint256 p;
        for (uint256 i; i < 46; ++i) {
            out[p++] = 0xE6;
            out[p++] = 0x97;
            out[p++] = 0xA5;
        }
        out[p++] = 0xC3;
        out[p++] = 0xA9;
        require(p == 140, "len");
        return string(out);
    }

    /// Escapes a string for use inside a JSON string: quote, backslash and control characters.
    function _jsonEscape(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory hexDigits = "0123456789abcdef";
        bytes memory out;
        for (uint256 i; i < b.length; ++i) {
            bytes1 ch = b[i];
            if (ch == '"' || ch == "\\") {
                out = abi.encodePacked(out, "\\", ch);
            } else if (uint8(ch) < 0x20) {
                out = abi.encodePacked(out, "\\u00", hexDigits[uint8(ch) >> 4], hexDigits[uint8(ch) & 0x0f]);
            } else {
                out = abi.encodePacked(out, ch);
            }
        }
        return string(out);
    }

    function _add(address token, address payee, uint256 amount, uint64 expiry, string memory ref_, bytes32 salt)
        internal
    {
        require(bytes(ref_).length <= 140, "reference too long");
        bytes32 refHash = keccak256(abi.encodePacked(salt, bytes(ref_)));
        Terms memory t = Terms({token: token, payee: payee, amount: amount, expiry: expiry, refHash: refHash});
        bytes32 id = f.invoiceId(t);
        address vault = f.vaultOf(t);
        string memory terms = string.concat(
            '"terms": { "token": "',
            vm.toString(token),
            '", "payee": "',
            vm.toString(payee),
            '", "amount": "',
            vm.toString(amount),
            '", "expiry": ',
            vm.toString(uint256(expiry)),
            ', "reference": "',
            _jsonEscape(ref_),
            '", "salt": "',
            vm.toString(salt),
            '" }'
        );
        _items.push(
            string.concat(
                '  { "chainId": 56, "factory": "',
                vm.toString(address(f)),
                '", "vaultImplementation": "',
                vm.toString(f.vaultImplementation()),
                '", ',
                terms,
                ', "refHash": "',
                vm.toString(refHash),
                '", "invoiceId": "',
                vm.toString(id),
                '", "vault": "',
                vm.toString(vault),
                '" }'
            )
        );
    }
}
