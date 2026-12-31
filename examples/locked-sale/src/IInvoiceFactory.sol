// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice The terms of a payment request. Same fields, same order as contracts/src/Terms.sol.
struct Terms {
    address token; // address(0) means native BNB
    address payee;
    uint256 amount; // in token base units
    uint64 expiry; // unix seconds; the factory never enforces it
    bytes32 refHash; // keccak256(abi.encodePacked(salt, bytes(reference)))
}

/// @notice The part of InvoiceFactory that a contract needs to wait for a payment.
interface IInvoiceFactory {
    /// @notice Overpaid is paid too: one base unit from a stranger turns Paid into Overpaid.
    /// Compare `totalPaid` with the amount, never test for `Paid`.
    enum Status {
        None,
        Partial,
        Paid,
        Overpaid
    }

    /// @notice The id that commits all terms, the chain and the factory.
    function invoiceId(Terms calldata t) external view returns (bytes32);

    /// @notice Moves what waits at the request's address to the payee and adds it to the record.
    /// Anyone may call. Reverts when nothing waits there.
    function settle(Terms calldata t) external returns (uint256 swept);

    /// @notice The record. `totalPaid` has already moved to the payee. It counts every payment
    /// under these terms, also one from before your contract used the id.
    /// It does not say who paid. The payee can pay itself, with the same coin again and again, so never
    /// reward the payee for a record, and do not name a payee contract that others can empty.
    function invoices(bytes32 id)
        external
        view
        returns (uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements);

    /// @notice The record, and `pending`: what waits at the request's address, not settled yet.
    /// `pending` is 0 when the balance call of the token fails.
    function statusOf(Terms calldata t) external view returns (Status status, uint256 totalPaid, uint256 pending);
}
