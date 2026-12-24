// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {OneItem} from "../run/OneItem.sol";
import {LockedSale} from "../src/LockedSale.sol";

/// The collection of run/, and the pinned code that the local page deploys.
contract RunTest is Test {
    string constant PINNED = "./run/contracts.json";
    address holder = makeAddr("holder");

    function testTheHolderGetsTheOnlyItem() public {
        OneItem item = new OneItem(holder);
        assertEq(item.ownerOf(1), holder);
        assertEq(item.balanceOf(holder), 1);
        assertTrue(item.supportsInterface(type(IERC721).interfaceId));
        assertGt(bytes(item.tokenURI(1)).length, 0);
        vm.expectRevert();
        item.tokenURI(2);
    }

    /// run/contracts.json holds exactly the code of these sources, with this compiler.
    function testThePinnedCodeIsTheCodeOfTheSources() public view {
        string memory json = vm.readFile(PINNED);
        address factory = vm.parseJsonAddress(vm.readFile("../../contracts/deployments/predicted.json"), ".factory");
        address usdt = 0x55d398326f99059fF775485246999027B3197955;
        bytes memory saleCode = abi.encodePacked(type(LockedSale).creationCode, abi.encode(factory, usdt));
        assertEq(vm.parseJsonBytes(json, ".sale.initCode"), saleCode);
        assertEq(vm.parseJsonBytes(json, ".item.creationCode"), type(OneItem).creationCode);
        assertEq(
            vm.parseJsonAddress(json, ".sale.address"),
            vm.computeCreate2Address(
                keccak256("locked-sale.v1"), keccak256(saleCode), 0x4e59b44847b379578588920cA78FbF26c0B4956C
            )
        );
    }
}
