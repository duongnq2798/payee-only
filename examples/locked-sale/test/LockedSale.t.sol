// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {InvoiceFactory} from "payee-only/src/InvoiceFactory.sol";
import {Terms as RealTerms} from "payee-only/src/Terms.sol";
import {Common} from "payee-only/script/Common.sol";
import {IInvoiceFactory, Terms} from "../src/IInvoiceFactory.sol";
import {LockedSale} from "../src/LockedSale.sol";

contract MockToken is ERC20("Mock USDT", "USDT") {
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Counts how often an item left `watched`, and can call `watched` back before each transfer.
contract MockItem is ERC721("Mock item", "ITEM") {
    address public watched;
    bytes[] internal calls;
    bytes[] public answers;
    mapping(uint256 tokenId => uint256) public exits;

    function mint(address to, uint256 tokenId) external {
        _mint(to, tokenId);
    }

    function watch(address watched_) external {
        watched = watched_;
    }

    function callBackWith(bytes calldata data) external {
        calls.push(data);
    }

    function transferFrom(address from, address to, uint256 tokenId) public virtual override {
        for (uint256 i = answers.length; i < calls.length; ++i) {
            answers.push();
            (bool ok, bytes memory answer) = watched.call(calls[i]);
            answers[i] = ok ? bytes("succeeded") : answer;
        }
        super.transferFrom(from, to, tokenId);
        if (from == watched) ++exits[tokenId];
    }
}

/// An NFT contract that does not report the final ERC-721 interface.
contract DraftItem is MockItem {
    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId != type(IERC721).interfaceId && super.supportsInterface(interfaceId);
    }
}

/// An NFT contract that ignores a transfer it does not allow, instead of reverting.
contract SilentItem is MockItem {
    bool public paused;

    function setPaused(bool paused_) external {
        paused = paused_;
    }

    function transferFrom(address from, address to, uint256 tokenId) public override {
        if (!paused && ownerOf(tokenId) == from && _isAuthorized(from, msg.sender, tokenId)) {
            super.transferFrom(from, to, tokenId);
        }
    }
}

/// Tells the receiver about a transfer, as some tokens do.
contract CallingToken is MockToken {
    function transfer(address to, uint256 amount) public override returns (bool) {
        super.transfer(to, amount);
        ReopeningSeller(to).onMoney();
        return true;
    }
}

/// A contract that knows nothing about NFTs.
contract PlainContract {}

abstract contract SaleSetup is Test {
    uint256 constant PRICE = 25e18;
    uint64 constant EXPIRY = 1_800_000_000;
    uint256 constant DEADLINE = uint256(EXPIRY) + 3 days;

    InvoiceFactory factory;
    MockToken token;
    MockItem item;
    LockedSale sale;
    address seller = makeAddr("seller");
    address buyer = makeAddr("buyer");
    address stranger = makeAddr("stranger");

    function setUp() public virtual {
        vm.warp(EXPIRY - 1 hours);
        factory = new InvoiceFactory();
        token = new MockToken();
        sale = new LockedSale(IInvoiceFactory(address(factory)), address(token));
        item = new MockItem();
        item.watch(address(sale));
    }

    function _open(uint256 tokenId, uint256 price, bytes32 refHash) internal returns (bytes32 id) {
        item.mint(seller, tokenId);
        vm.startPrank(seller);
        item.approve(address(sale), tokenId);
        id = sale.open(item, tokenId, buyer, price, EXPIRY, refHash);
        vm.stopPrank();
    }

    function _real(bytes32 id) internal view returns (RealTerms memory) {
        Terms memory t = sale.termsOf(id);
        return RealTerms(t.token, t.payee, t.amount, t.expiry, t.refHash);
    }

    /// The bridge delivers to the request's address.
    function _pay(bytes32 id, uint256 amount) internal {
        token.mint(factory.vaultOf(_real(id)), amount);
    }

    function _isOpen(bytes32 id) internal view returns (bool open_) {
        (,, open_,,,,,) = sale.sales(id);
    }
}

contract LockedSaleTest is SaleSetup {
    bytes32 id;

    function setUp() public override {
        super.setUp();
        id = _open(1, PRICE, "ref 1");
    }

    function _expectNotPaid(uint256 totalPaid) internal {
        vm.expectRevert(abi.encodeWithSelector(LockedSale.NotPaidYet.selector, totalPaid, PRICE));
    }

    // --- open

    function testOpenLocksTheItemAndCommitsTheTerms() public {
        item.mint(seller, 2);
        vm.startPrank(seller);
        item.approve(address(sale), 2);
        bytes32 expected = factory.invoiceId(RealTerms(address(token), seller, PRICE, EXPIRY, "ref 2"));
        vm.expectEmit(address(sale));
        emit LockedSale.SaleOpened(expected, seller, buyer, item, 2, PRICE, EXPIRY, "ref 2");
        assertEq(sale.open(item, 2, buyer, PRICE, EXPIRY, "ref 2"), expected);
        vm.stopPrank();

        assertEq(item.ownerOf(2), address(sale));
        assertTrue(_isOpen(expected));
        assertEq(
            abi.encode(sale.termsOf(expected)), abi.encode(address(token), seller, PRICE, EXPIRY, bytes32("ref 2"))
        );
    }

    function testOpenRefusesAnInvalidSale() public {
        vm.startPrank(seller);
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(item, 2, buyer, 0, EXPIRY, "ref 2");
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(item, 2, address(0), PRICE, EXPIRY, "ref 2");
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(item, 2, address(sale), PRICE, EXPIRY, "ref 2");
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(item, 2, buyer, PRICE, uint64(block.timestamp), "ref 2");
        vm.expectRevert(LockedSale.InvalidSale.selector); // milliseconds
        sale.open(item, 2, buyer, PRICE, uint64(block.timestamp + 2 hours) * 1000, "ref 2");
        DraftItem draft = new DraftItem();
        vm.expectRevert(LockedSale.InvalidSale.selector);
        sale.open(draft, 2, buyer, PRICE, EXPIRY, "ref 2");
        vm.expectRevert(LockedSale.InvalidSale.selector); // native BNB
        new LockedSale(IInvoiceFactory(address(factory)), address(0));
    }

    function testSameTermsTwice() public {
        item.mint(seller, 2);
        vm.startPrank(seller);
        item.approve(address(sale), 2);
        vm.expectRevert(LockedSale.IdUsed.selector);
        sale.open(item, 2, buyer, PRICE, EXPIRY, "ref 1");

        // Also after the first sale is closed.
        _pay(id, PRICE);
        sale.handOver(id);
        vm.expectRevert(LockedSale.IdUsed.selector);
        sale.open(item, 2, buyer, PRICE, EXPIRY, "ref 1");
    }

    /// The request was paid before the sale: that money must not release an item.
    function testOpenRefusesARequestThatIsAlreadyPaid() public {
        RealTerms memory t = RealTerms(address(token), seller, PRICE, EXPIRY, "old");
        token.mint(factory.vaultOf(t), PRICE);
        vm.prank(seller);
        vm.expectRevert(LockedSale.IdUsed.selector);
        sale.open(item, 2, buyer, PRICE, EXPIRY, "old");
        factory.settle(t);
        vm.prank(seller);
        vm.expectRevert(LockedSale.IdUsed.selector);
        sale.open(item, 2, buyer, PRICE, EXPIRY, "old");
    }

    function testOpenNeedsTheItem() public {
        SilentItem silent = new SilentItem();
        silent.mint(seller, 7);
        vm.prank(seller);
        vm.expectRevert(LockedSale.ItemNotReceived.selector); // not approved, transferFrom did nothing
        sale.open(silent, 7, buyer, PRICE, EXPIRY, "silent");

        vm.startPrank(seller);
        silent.approve(address(sale), 7);
        sale.open(silent, 7, buyer, PRICE, EXPIRY, "silent");
        vm.stopPrank();

        // The item is locked for the seller. A stranger cannot open a sale of it and take it "back".
        vm.prank(stranger);
        vm.expectRevert(LockedSale.ItemNotReceived.selector);
        sale.open(silent, 7, stranger, PRICE, EXPIRY, "theft");
    }

    // --- handOver

    function testWholeSale() public {
        _pay(id, PRICE); // money waits at the address, nobody has settled
        vm.expectEmit(address(sale));
        emit LockedSale.HandedOver(id, buyer);
        vm.prank(stranger);
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
        assertEq(token.balanceOf(seller), PRICE);
        assertFalse(_isOpen(id));
    }

    function testSettledBySomebodyElse() public {
        _pay(id, PRICE);
        vm.prank(stranger);
        factory.settle(_real(id));
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
    }

    function testNotPaid() public {
        _expectNotPaid(0);
        sale.handOver(id);
        assertEq(item.ownerOf(1), address(sale));
    }

    function testOneBaseUnitShortThenPaidInFull() public {
        _pay(id, PRICE - 1);
        _expectNotPaid(PRICE - 1);
        sale.handOver(id);
        assertEq(token.balanceOf(seller), 0, "handOver settles nothing when the price is not there");

        factory.settle(_real(id));
        _expectNotPaid(PRICE - 1);
        sale.handOver(id);

        _pay(id, 1);
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
        assertEq(token.balanceOf(seller), PRICE);
    }

    function testOverpaid() public {
        _pay(id, PRICE + 5e18);
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
        assertEq(token.balanceOf(seller), PRICE + 5e18);
    }

    /// The status becomes Overpaid and never Paid. The sale compares amounts, so nothing is blocked.
    function testOneBaseUnitFromAStranger() public {
        _pay(id, 1);
        factory.settle(_real(id));
        _pay(id, PRICE);
        factory.settle(_real(id));
        (IInvoiceFactory.Status status,,) = IInvoiceFactory(address(factory)).statusOf(sale.termsOf(id));
        assertEq(uint8(status), uint8(IInvoiceFactory.Status.Overpaid));
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
    }

    /// The price waits but cannot move, for example because the token froze the seller. The answer
    /// is the reason and never "not paid yet", which would invite a second payment.
    function testMoneyThatCannotMove() public {
        _pay(id, PRICE);
        vm.mockCallRevert(address(token), abi.encodeWithSelector(token.transfer.selector), "frozen");
        vm.expectRevert("frozen");
        sale.handOver(id);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(LockedSale.AlreadyPaid.selector);
        sale.takeBack(id);

        vm.clearMockedCalls();
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
    }

    /// Too little gas must not look like "not paid yet" either.
    function testHandOverWithLittleGas() public {
        _pay(id, PRICE);
        for (uint256 gas_ = 2_000; gas_ < 400_000; gas_ += 397) {
            uint256 before = vm.snapshotState();
            vm.cool(address(sale));
            vm.cool(address(factory));
            vm.cool(address(token));
            vm.cool(address(item));
            (bool ok, bytes memory answer) = address(sale).call{gas: gas_}(abi.encodeCall(sale.handOver, (id)));
            assertTrue(ok || bytes4(answer) != LockedSale.NotPaidYet.selector);
            vm.revertToState(before);
        }
    }

    function testItemThatDoesNotMoveOut() public {
        SilentItem silent = new SilentItem();
        item = silent;
        bytes32 paid = _open(2, PRICE, "ref 2");
        bytes32 unpaid = _open(3, PRICE, "ref 3");
        _pay(paid, PRICE);
        vm.warp(DEADLINE + 1);

        silent.setPaused(true);
        vm.expectRevert(LockedSale.ItemNotMoved.selector);
        sale.handOver(paid);
        vm.expectRevert(LockedSale.ItemNotMoved.selector);
        sale.takeBack(unpaid);

        silent.setPaused(false);
        sale.handOver(paid);
        sale.takeBack(unpaid);
        assertEq(silent.ownerOf(2), buyer);
        assertEq(silent.ownerOf(3), seller);
    }

    function testTwoSalesOnePayment() public {
        bytes32 id2 = _open(2, PRICE, "ref 2");
        _pay(id2, PRICE);
        _expectNotPaid(0);
        sale.handOver(id);
        sale.handOver(id2);
        _expectNotPaid(0);
        sale.handOver(id);
        assertEq(item.ownerOf(1), address(sale));
        assertEq(item.ownerOf(2), buyer);
    }

    /// Money sent under any other terms is not a payment of this sale.
    function testAlteredTerms() public {
        for (uint256 i; i < 5; ++i) {
            RealTerms memory t = _real(id);
            if (i == 0) t.token = address(new MockToken());
            if (i == 1) t.payee = stranger;
            if (i == 2) t.amount = 1;
            if (i == 3) t.expiry += 1;
            if (i == 4) t.refHash = "ref x";
            MockToken(t.token).mint(factory.vaultOf(t), PRICE);
            factory.settle(t);
            _expectNotPaid(0);
            sale.handOver(id);
        }
    }

    function testDoubleHandOver() public {
        _pay(id, PRICE);
        sale.handOver(id);
        // The buyer sends the item back by mistake. It must not leave a second time.
        vm.prank(buyer);
        item.transferFrom(buyer, address(sale), 1);
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.handOver(id);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.takeBack(id);
    }

    function testUnknownSale() public {
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.handOver("unknown");
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.takeBack("unknown");
        assertEq(sale.termsOf("unknown").payee, address(0));
    }

    function testRecipientWithoutNftSupport() public {
        address plain = address(new PlainContract());
        item.mint(seller, 2);
        vm.startPrank(seller);
        item.approve(address(sale), 2);
        bytes32 id2 = sale.open(item, 2, plain, PRICE, EXPIRY, "ref 2");
        vm.stopPrank();
        _pay(id2, PRICE);
        sale.handOver(id2);
        assertEq(item.ownerOf(2), plain);
    }

    // --- takeBack

    function testTakeBackOnlyAfterTheGraceTime() public {
        vm.warp(DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(LockedSale.TooEarly.selector, DEADLINE));
        sale.takeBack(id);

        vm.warp(DEADLINE + 1);
        vm.expectEmit(address(sale));
        emit LockedSale.TakenBack(id, seller);
        vm.prank(stranger);
        sale.takeBack(id);
        assertEq(item.ownerOf(1), seller);

        // Not "not paid YET": whoever pays now gets nothing.
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.handOver(id);
        // Money that comes even later goes to the seller and moves no item.
        _pay(id, PRICE);
        vm.expectRevert(LockedSale.NotOpen.selector);
        sale.handOver(id);
    }

    function testTakeBackAfterAPartialPayment() public {
        _pay(id, PRICE / 2);
        factory.settle(_real(id));
        _pay(id, PRICE / 2 - 1);
        vm.warp(DEADLINE + 1);
        sale.takeBack(id);
        assertEq(item.ownerOf(1), seller);
        assertEq(token.balanceOf(seller), PRICE / 2);
    }

    function testTakeBackToASellerWithoutNftSupport() public {
        seller = address(new PlainContract());
        bytes32 id2 = _open(2, PRICE, "ref 2");
        vm.warp(DEADLINE + 1);
        sale.takeBack(id2);
        assertEq(item.ownerOf(2), seller);
    }

    /// Late, not settled, or settled in part: once the full price is there the item is the buyer's.
    function testTakeBackWithTheFullPriceThere() public {
        vm.warp(DEADLINE + 1);
        _pay(id, 10e18);
        factory.settle(_real(id));
        _pay(id, PRICE - 10e18);
        vm.expectRevert(LockedSale.AlreadyPaid.selector);
        sale.takeBack(id);
        factory.settle(_real(id));
        vm.expectRevert(LockedSale.AlreadyPaid.selector);
        sale.takeBack(id);
        sale.handOver(id);
        assertEq(item.ownerOf(1), buyer);
    }

    /// The record is at the maximum and more waits: the sum would overflow.
    function testTakeBackWithASaturatedRecord() public {
        _pay(id, type(uint256).max);
        factory.settle(_real(id));
        address payTo = factory.vaultOf(_real(id));
        vm.prank(seller);
        token.transfer(payTo, 1e18);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(LockedSale.AlreadyPaid.selector);
        sale.takeBack(id);
    }

    /// The factory counts a failed `balanceOf` as zero. A caller who sends too little gas must not
    /// be able to use that to make a waiting payment invisible.
    function testTakeBackWithLittleGas() public {
        _pay(id, PRICE);
        vm.warp(DEADLINE + 1);
        for (uint256 gas_ = 2_000; gas_ < 120_000; gas_ += 97) {
            vm.cool(address(sale));
            vm.cool(address(factory));
            vm.cool(address(token));
            vm.cool(address(item));
            (bool ok,) = address(sale).call{gas: gas_}(abi.encodeCall(sale.takeBack, (id)));
            assertFalse(ok);
        }
        assertEq(item.ownerOf(1), address(sale));
    }

    // --- call backs

    function testItemThatCallsBack() public {
        // While the item comes in, the sale is known but not paid.
        bytes32 id2 = factory.invoiceId(RealTerms(address(token), seller, PRICE, EXPIRY, "ref 2"));
        item.callBackWith(abi.encodeCall(sale.handOver, (id2)));
        assertEq(_open(2, PRICE, "ref 2"), id2);
        assertEq(item.answers(0), abi.encodeWithSelector(LockedSale.NotPaidYet.selector, 0, PRICE));

        // While it goes to the recipient, the sale is closed.
        _pay(id2, PRICE);
        vm.warp(DEADLINE + 1);
        item.callBackWith(abi.encodeCall(sale.handOver, (id2)));
        item.callBackWith(abi.encodeCall(sale.takeBack, (id2)));
        sale.handOver(id2);
        assertEq(item.answers(1), abi.encodeWithSelector(LockedSale.NotOpen.selector));
        assertEq(item.answers(2), abi.encodeWithSelector(LockedSale.NotOpen.selector));
        assertEq(item.ownerOf(2), buyer);

        // While it goes back to the seller, too.
        item.callBackWith(abi.encodeCall(sale.takeBack, (id)));
        sale.takeBack(id);
        assertEq(item.answers(3), abi.encodeWithSelector(LockedSale.NotOpen.selector));
        assertEq(item.ownerOf(1), seller);
    }

    /// `handOver` pays the seller before it moves the item. With a token that tells the receiver, a
    /// seller contract gets control there. It tries to hand the item over itself and to lock it
    /// again for a new sale, so that the outer call would move the item of the new sale.
    function testPayeeThatCallsBack() public {
        CallingToken calling = new CallingToken();
        LockedSale sale2 = new LockedSale(IInvoiceFactory(address(factory)), address(calling));
        ReopeningSeller s = new ReopeningSeller(sale2, item);
        item.watch(address(sale2));
        item.mint(address(s), 2);
        bytes32 id2 = s.open("ref 2");
        calling.mint(factory.vaultOf(RealTerms(address(calling), address(s), 1 ether, EXPIRY, "ref 2")), 1 ether);
        sale2.handOver(id2);
        assertTrue(s.called());
        assertEq(item.exits(2), 1);
        assertEq(item.ownerOf(2), address(s));
    }

    // --- fuzz

    /// Two payments at any time, settled or not: exactly one of handOver and takeBack is possible.
    function testFuzzOneWayOut(uint256 price, uint256 first, uint256 second, uint256 at, bool settled) public {
        price = bound(price, 1, type(uint128).max);
        first = bound(first, 0, price + 1);
        second = bound(second, 0, price - (first < price ? first : price) + 1);
        at = bound(at, block.timestamp, DEADLINE + 30 days);

        bytes32 id2 = _open(2, price, "ref 2");
        _pay(id2, first);
        if (settled && first > 0) factory.settle(_real(id2));
        vm.warp(at);
        _pay(id2, second);

        if (first + second >= price) {
            if (at > DEADLINE) vm.expectRevert(LockedSale.AlreadyPaid.selector);
            else vm.expectRevert(abi.encodeWithSelector(LockedSale.TooEarly.selector, DEADLINE));
            sale.takeBack(id2);
            sale.handOver(id2);
            assertEq(item.ownerOf(2), buyer);
            assertGe(token.balanceOf(seller), price);
        } else {
            vm.expectRevert(abi.encodeWithSelector(LockedSale.NotPaidYet.selector, first + second, price));
            sale.handOver(id2);
            if (at <= DEADLINE) vm.expectRevert(abi.encodeWithSelector(LockedSale.TooEarly.selector, DEADLINE));
            sale.takeBack(id2);
            assertEq(item.ownerOf(2), at > DEADLINE ? seller : address(sale));
        }
    }
}

/// Seller and recipient in one contract, see testPayeeThatCallsBack.
contract ReopeningSeller {
    LockedSale immutable sale;
    MockItem immutable item;
    bytes32 id;
    bool public called;

    constructor(LockedSale sale_, MockItem item_) {
        sale = sale_;
        item = item_;
    }

    function open(bytes32 refHash) public returns (bytes32) {
        item.approve(address(sale), 2);
        id = sale.open(item, 2, address(this), 1 ether, 1_800_000_000, refHash);
        return id;
    }

    function onMoney() external {
        called = true;
        try sale.handOver(id) {
            open("ref 3");
        } catch {}
    }
}

/// src/IInvoiceFactory.sol against the real factory and the committed test vectors.
contract InterfaceTest is Test {
    function testSameIdsAsTheRealFactoryAndTheVectors() public {
        vm.chainId(Common.CHAIN_ID);
        vm.etch(Common.CREATE2_DEPLOYER, Common.CREATE2_DEPLOYER_CODE);
        (bool ok,) = Common.CREATE2_DEPLOYER.call(abi.encodePacked(Common.salt(), Common.initCode()));
        assertTrue(ok);
        address at = Common.factoryAddress();
        assertEq(at, vm.parseJsonAddress(vm.readFile("../../contracts/deployments/predicted.json"), ".factory"));

        string memory json = vm.readFile("../../contracts/test-vectors/invoices.json");
        uint256 n;
        for (; vm.keyExistsJson(json, _key(n, "")); ++n) {
            Terms memory t = Terms({
                token: vm.parseJsonAddress(json, _key(n, ".terms.token")),
                payee: vm.parseJsonAddress(json, _key(n, ".terms.payee")),
                amount: vm.parseJsonUint(json, _key(n, ".terms.amount")),
                expiry: uint64(vm.parseJsonUint(json, _key(n, ".terms.expiry"))),
                refHash: vm.parseJsonBytes32(json, _key(n, ".refHash"))
            });
            bytes32 expected = vm.parseJsonBytes32(json, _key(n, ".invoiceId"));
            assertEq(IInvoiceFactory(at).invoiceId(t), expected, "through the interface");
            _compare(InvoiceFactory(at), t, expected);
        }
        assertGe(n, 8, "at least eight vectors");
    }

    function testFuzzSameEncoding(Terms memory t) public {
        InvoiceFactory f = new InvoiceFactory();
        _compare(f, t, IInvoiceFactory(address(f)).invoiceId(t));
    }

    function testSameFunctions() public pure {
        assertEq(IInvoiceFactory.invoiceId.selector, InvoiceFactory.invoiceId.selector);
        assertEq(IInvoiceFactory.settle.selector, InvoiceFactory.settle.selector);
        assertEq(IInvoiceFactory.invoices.selector, InvoiceFactory.invoices.selector);
        assertEq(IInvoiceFactory.statusOf.selector, InvoiceFactory.statusOf.selector);
    }

    function _compare(InvoiceFactory f, Terms memory t, bytes32 expected) internal view {
        RealTerms memory real =
            RealTerms({token: t.token, payee: t.payee, amount: t.amount, expiry: t.expiry, refHash: t.refHash});
        assertEq(abi.encode(t), abi.encode(real), "encoding");
        assertEq(f.invoiceId(real), expected, "through the real struct");
    }

    function _key(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat("$[", vm.toString(i), "]", field);
    }
}

/// Random calls on four sales. A wrong exit is written down, because a revert here is not a failure.
contract Handler is SaleSetup {
    bytes32[4] public ids;
    string public wrong;

    constructor() {
        SaleSetup.setUp();
        for (uint256 i; i < 4; ++i) {
            ids[i] = _open(i, PRICE + i, bytes32(i));
        }
    }

    function pay(uint256 i, uint256 amount) external {
        _pay(ids[i % 4], bound(amount, 1, PRICE));
    }

    function settle(uint256 i) external {
        factory.settle(_real(ids[i % 4]));
    }

    function wait_(uint256 time) external {
        vm.warp(block.timestamp + bound(time, 1, 1 days));
    }

    function handOver(uint256 i) external {
        i %= 4;
        uint256 before = _paid(i);
        uint256 balance = token.balanceOf(seller);
        sale.handOver(ids[i]);
        if (before + token.balanceOf(seller) - balance < PRICE + i) wrong = "handed over, price not with the seller";
        if (item.ownerOf(i) != buyer) wrong = "handed over to somebody else";
    }

    function takeBack(uint256 i) external {
        i %= 4;
        uint256 there = _paid(i) + token.balanceOf(factory.vaultOf(_real(ids[i])));
        sale.takeBack(ids[i]);
        if (there >= PRICE + i) wrong = "taken back, price is there";
        if (block.timestamp <= DEADLINE) wrong = "taken back too early";
        if (item.ownerOf(i) != seller) wrong = "taken back to somebody else";
    }

    function _paid(uint256 i) internal view returns (uint256 totalPaid) {
        (totalPaid,,,) = factory.invoices(ids[i]);
    }

    function check() external view {
        assertEq(wrong, "");
        for (uint256 i; i < 4; ++i) {
            bool open_ = _isOpen(ids[i]);
            assertEq(item.exits(i), open_ ? 0 : 1, "exits");
            assertEq(item.ownerOf(i) == address(sale), open_, "a locked item is an open sale");
        }
    }
}

contract LockedSaleInvariantTest is Test {
    Handler handler;

    function setUp() public {
        handler = new Handler();
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](5);
        selectors[0] = Handler.pay.selector;
        selectors[1] = Handler.settle.selector;
        selectors[2] = Handler.wait_.selector;
        selectors[3] = Handler.handOver.selector;
        selectors[4] = Handler.takeBack.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
    }

    /// The item leaves once: to the buyer after the full price, or to the seller after the deadline
    /// when the full price is not there.
    function invariant_theItemLeavesOnceAndTheRightWay() public view {
        handler.check();
    }
}
