// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {console} from "forge-std/Test.sol";
import {Terms} from "../src/Terms.sol";
import {Base} from "./Base.sol";

/// Measures the gas numbers quoted in the README (run with -vv). Every call is its own
/// transaction (isolate mode), so accounts and slots are cold. The numbers are the gas used by
/// the transaction, intrinsic 21,000 included. MockToken stands in for the ERC-20.
contract GasTest is Base {
    function _used() internal view returns (uint256) {
        return vm.lastCallGas().gasTotalUsed;
    }

    function testMeasureGas() public {
        Terms memory t = _terms();
        address v = _fund(t, 10e18);
        f.settle(t);
        uint256 first = _used();
        console.log("settle, ERC-20, first (deploys the clone):", first);

        token.mint(v, 1e18);
        f.settle(t);
        uint256 repeat = _used();
        console.log("settle, ERC-20, repeat (clone exists):", repeat);

        Terms memory n = _terms(address(0), payee, 1);
        address nv = f.vaultOf(n);
        vm.deal(nv, 1 ether);
        f.settle(n);
        console.log("settle, native BNB, first (deploys the clone):", _used());
        vm.deal(nv, 1 ether);
        f.settle(n);
        console.log("settle, native BNB, repeat (clone exists):", _used());

        Terms memory r = _terms(address(token), payee, 2);
        address rv = f.vaultOf(r);
        other.mint(rv, 5);
        f.recover(r, address(other));
        console.log("recover, ERC-20, first (deploys the clone):", _used());
        other.mint(rv, 5);
        f.recover(r, address(other));
        console.log("recover, ERC-20, repeat (clone exists):", _used());

        f.statusOf(t);
        console.log("statusOf (calls the token):", _used());
        f.invoices(f.invoiceId(t));
        console.log("invoices (storage only):", _used());

        assertLt(repeat, first);
    }
}
