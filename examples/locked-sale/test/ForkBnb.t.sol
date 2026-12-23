// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {InvoiceFactory} from "payee-only/src/InvoiceFactory.sol";
import {Terms as RealTerms} from "payee-only/src/Terms.sol";
import {Common} from "payee-only/script/Common.sol";
import {IInvoiceFactory, Terms} from "../src/IInvoiceFactory.sol";
import {LockedSale} from "../src/LockedSale.sol";
import {MockItem} from "./LockedSale.t.sol";

/// The whole sale on a local fork of BNB Chain mainnet: the real USDT contract, and the factory at
/// its predicted address. Nothing is sent to the real chain. Skipped when SKIP_FORK=1.
contract ForkBnbTest is Test {
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant FACTORY = 0x405D8122ccCeb46dC3d133b3CdC33B18d96a6C97;

    address seller = makeAddr("seller");
    address buyer = makeAddr("buyer");
    address bridge = makeAddr("bridge");
    LockedSale sale;
    MockItem item;

    function setUp() public {
        if (keccak256(bytes(vm.envOr("SKIP_FORK", string("")))) == keccak256("1")) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork("https://bsc-dataseed.bnbchain.org");
        assertEq(block.chainid, 56);
        if (FACTORY.code.length == 0) {
            (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
            assertTrue(ok);
        }
        assertGt(FACTORY.code.length, 0, "factory at the predicted address");
        sale = new LockedSale(IInvoiceFactory(FACTORY), USDT);
        item = new MockItem();
    }

    function _open() internal returns (bytes32 id, address payTo) {
        item.mint(seller, 1);
        vm.startPrank(seller);
        item.approve(address(sale), 1);
        id = sale.open(item, 1, buyer, 25e18, uint64(block.timestamp + 2 hours), keccak256("salt and reference"));
        vm.stopPrank();
        Terms memory t = sale.termsOf(id);
        payTo = InvoiceFactory(FACTORY).vaultOf(RealTerms(t.token, t.payee, t.amount, t.expiry, t.refHash));
        deal(USDT, bridge, 25e18);
    }

    function testWholeSaleWithRealUsdt() public {
        (bytes32 id, address payTo) = _open();
        vm.expectRevert(abi.encodeWithSelector(LockedSale.NotPaidYet.selector, 0, 25e18));
        sale.handOver(id);

        vm.prank(bridge);
        IERC20(USDT).transfer(payTo, 25e18);
        sale.handOver(id);

        assertEq(item.ownerOf(1), buyer);
        assertEq(IERC20(USDT).balanceOf(seller), 25e18);
        assertEq(IERC20(USDT).balanceOf(payTo), 0);
    }

    function testTakeBackWithRealUsdt() public {
        (bytes32 id, address payTo) = _open();
        vm.warp(block.timestamp + 2 hours + 3 days + 1);
        uint256 unpaid = vm.snapshotState();

        vm.prank(bridge);
        IERC20(USDT).transfer(payTo, 25e18);
        vm.expectRevert(LockedSale.AlreadyPaid.selector);
        sale.takeBack(id);

        vm.revertToState(unpaid);
        sale.takeBack(id);
        assertEq(item.ownerOf(1), seller);
    }

    /// "My DeFi Pet", written for a draft of ERC-721: its transferFrom needs an approval even when
    /// the holder calls it. The sale would get the item and could never send it.
    function testRefusesARealDraftItem() public {
        IERC721 pet = IERC721(0xea2e87ff1bc1E52b640452694E2F143F7f8D64bE);
        address owner = pet.ownerOf(1000);
        vm.startPrank(owner);
        vm.expectRevert(); // the reason: not even the holder can call transferFrom
        pet.transferFrom(owner, buyer, 1000);
        pet.approve(address(sale), 1000);
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(pet, 1000, buyer, 25e18, uint64(block.timestamp + 2 hours), "pet");
    }

    /// With little gas the real USDT contract must not make a waiting payment look absent:
    /// takeBack must fail, and handOver must not say "not paid yet".
    function testLittleGasWithRealUsdt() public {
        (bytes32 id, address payTo) = _open();
        uint64 start = uint64(block.timestamp);
        vm.prank(bridge);
        IERC20(USDT).transfer(payTo, 25e18);
        for (uint256 gas_ = 2_000; gas_ < 200_000; gas_ += 397) {
            uint256 before = vm.snapshotState();
            _cool(payTo);
            (bool ok, bytes memory answer) = address(sale).call{gas: gas_}(abi.encodeCall(sale.handOver, (id)));
            assertTrue(ok || bytes4(answer) != LockedSale.NotPaidYet.selector);
            vm.revertToState(before);

            vm.warp(start + 2 hours + 3 days + 1);
            _cool(payTo);
            (ok,) = address(sale).call{gas: gas_}(abi.encodeCall(sale.takeBack, (id)));
            assertFalse(ok);
            vm.revertToState(before);
        }
    }

    function _cool(address payTo) internal {
        vm.cool(address(sale));
        vm.cool(FACTORY);
        vm.cool(USDT);
        vm.cool(address(item));
        vm.cool(payTo);
    }
}
