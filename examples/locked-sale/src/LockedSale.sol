// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IInvoiceFactory, Terms} from "./IInvoiceFactory.sol";

/// @title LockedSale
/// @notice Example, not audited. A seller locks one NFT behind a payment request. When the
/// factory's record says the price is paid, anyone can hand the NFT to the named recipient.
contract LockedSale {
    struct Sale {
        address seller;
        uint64 expiry;
        bool open;
        address recipient;
        IERC721 item;
        uint256 tokenId;
        uint256 price;
        bytes32 refHash;
    }

    /// @notice Money sent before the expiry can arrive after it: the route needs minutes and may
    /// hold a transfer. The seller waits this much longer.
    uint256 public constant GRACE = 3 days;

    IInvoiceFactory public immutable factory;
    /// @notice USDT on BNB Chain in real use. Must be a plain ERC-20: no transfer fee, no rebasing,
    /// no pause and no freeze list. A payment that cannot move to the seller locks the item with it.
    /// Not native BNB: a seller contract could refuse it.
    address public immutable token;

    /// @notice Sale by invoice id. A closed sale stays here, so its id cannot be used again.
    mapping(bytes32 invoiceId => Sale) public sales;

    event SaleOpened(
        bytes32 indexed invoiceId,
        address indexed seller,
        address indexed recipient,
        IERC721 item,
        uint256 tokenId,
        uint256 price,
        uint64 expiry,
        bytes32 refHash
    );
    event HandedOver(bytes32 indexed invoiceId, address indexed recipient);
    event TakenBack(bytes32 indexed invoiceId, address indexed seller);

    error InvalidSale();
    error IdUsed();
    error ItemNotReceived();
    error ItemNotMoved();
    error NotOpen();
    error NotPaidYet(uint256 arrived, uint256 price);
    error TooEarly(uint256 until);
    error AlreadyPaid();

    constructor(IInvoiceFactory factory_, address token_) {
        if (token_ == address(0)) revert InvalidSale();
        factory = factory_;
        token = token_;
    }

    /// @notice Locks the item. The caller is the seller and the payee of the request, so nobody
    /// else can use up the seller's ids. Approve this contract for the item first. `expiry` is in
    /// seconds, at most a year ahead: a time in milliseconds would lock the item for good.
    function open(IERC721 item, uint256 tokenId, address recipient, uint256 price, uint64 expiry, bytes32 refHash)
        external
        returns (bytes32 invoiceId)
    {
        if (price == 0 || recipient == address(0) || recipient == address(this)) revert InvalidSale();
        if (expiry <= block.timestamp || expiry > block.timestamp + 365 days) revert InvalidSale();
        // Items from the drafts of ERC-721 do not report this interface. Some of them refuse
        // transferFrom to their own holder, so they would come in and never leave.
        if (!item.supportsInterface(type(IERC721).interfaceId)) revert InvalidSale();
        Terms memory t = Terms(token, msg.sender, price, expiry, refHash);
        invoiceId = factory.invoiceId(t);
        // A request that was paid before this sale must not release a second item.
        if (sales[invoiceId].seller != address(0) || _isCovered(t)) revert IdUsed();

        sales[invoiceId] = Sale(msg.sender, expiry, true, recipient, item, tokenId, price, refHash);
        emit SaleOpened(invoiceId, msg.sender, recipient, item, tokenId, price, expiry, refHash);

        // Both owner checks are for an NFT contract whose transferFrom fails without a revert.
        // Without the first one, a caller could open a sale of an item that is already locked here.
        if (item.ownerOf(tokenId) != msg.sender) revert ItemNotReceived();
        item.transferFrom(msg.sender, address(this), tokenId);
        if (item.ownerOf(tokenId) != address(this)) revert ItemNotReceived();
    }

    /// @notice Gives the item to the recipient once the price has moved to the seller. Anyone may call.
    function handOver(bytes32 invoiceId) external {
        Sale storage sale = sales[invoiceId];
        if (!sale.open) revert NotOpen();
        // Closed first: `settle` calls other contracts, and they can call back. A revert undoes it.
        sale.open = false;

        Terms memory t = termsOf(invoiceId);
        (, uint256 totalPaid, uint256 pending) = factory.statusOf(t);
        if (totalPaid < t.amount) {
            if (pending < t.amount - totalPaid) revert NotPaidYet(totalPaid + pending, t.amount);
            // The money waits at the request's address. When it cannot move, this shows why.
            factory.settle(t);
        }

        emit HandedOver(invoiceId, sale.recipient);
        _moveItem(sale, sale.recipient);
    }

    /// @notice Returns the item to the seller when the full price is not there after the deadline.
    /// Anyone may call.
    function takeBack(bytes32 invoiceId) external {
        Sale storage sale = sales[invoiceId];
        if (!sale.open) revert NotOpen();
        uint256 until = uint256(sale.expiry) + GRACE;
        if (block.timestamp <= until) revert TooEarly(until);
        if (_isCovered(termsOf(invoiceId))) revert AlreadyPaid();

        sale.open = false;
        emit TakenBack(invoiceId, sale.seller);
        _moveItem(sale, sale.seller);
    }

    /// @dev Not safeTransferFrom: it calls the receiver, and a receiver that reverts would keep a
    /// paid item here for good. The check is for an item that ignores a transfer without a revert.
    function _moveItem(Sale storage sale, address to) private {
        sale.item.transferFrom(address(this), to, sale.tokenId);
        if (sale.item.ownerOf(sale.tokenId) == address(this)) revert ItemNotMoved();
    }

    /// @notice The terms of the request that pays for this sale. The buyer compares them with the
    /// pay link. An unknown id has payee zero.
    function termsOf(bytes32 invoiceId) public view returns (Terms memory) {
        Sale storage sale = sales[invoiceId];
        return Terms(token, sale.seller, sale.price, sale.expiry, sale.refHash);
    }

    /// @dev True when the price is paid or waits at the request's address. Money there can only
    /// move to the seller, so a stranger who wants to block `takeBack` has to pay the full price,
    /// and nobody can make the sum smaller. Written without a sum: `totalPaid` can be the maximum.
    function _isCovered(Terms memory t) private view returns (bool) {
        (, uint256 totalPaid, uint256 pending) = factory.statusOf(t);
        return totalPaid >= t.amount || pending >= t.amount - totalPaid;
    }
}
