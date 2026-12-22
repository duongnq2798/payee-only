// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Terms} from "./Terms.sol";
import {InvoiceVault} from "./InvoiceVault.sol";

/// @title InvoiceFactory
/// @notice Derives an invoice address from committed terms and moves whatever arrives there to
/// the committed payee. No owner, no upgrade path, no fee, no pause, no batch function.
/// @dev A batch is a Multicall3 `aggregate3` call with `allowFailure` set: `settle` and `recover`
/// do not depend on the caller.
contract InvoiceFactory is ReentrancyGuardTransient {
    /// @notice The vault implementation that every invoice address clones.
    address public immutable vaultImplementation;

    /// @notice Settlement state of an invoice, from the amount settled so far.
    enum Status {
        None,
        Partial,
        Paid,
        Overpaid
    }

    /// @notice Emitted by every successful `settle`.
    /// @param invoiceId The invoice id.
    /// @param payee The committed payee, who received `amountSwept`.
    /// @param token The committed token, address(0) for native BNB.
    /// @param amountDue The committed amount.
    /// @param amountSwept The amount that left the invoice address in this settle.
    /// @param totalPaid The sum of `amountSwept` over all settles of this invoice so far.
    /// @param status The status after this settle.
    /// @param expiry The committed expiry. The contract does not compare it with anything.
    /// @param refHash The committed salted hash of the reference.
    /// @param vault The invoice address.
    /// @param previousSettledBlock Block of the previous settle of this invoice, 0 for the first.
    event InvoiceSettled(
        bytes32 indexed invoiceId,
        address indexed payee,
        address indexed token,
        uint256 amountDue,
        uint256 amountSwept,
        uint256 totalPaid,
        Status status,
        uint64 expiry,
        bytes32 refHash,
        address vault,
        uint64 previousSettledBlock
    );

    /// @notice Emitted by every successful `recover`.
    /// @param invoiceId The invoice id.
    /// @param payee The committed payee, who received `amount`.
    /// @param asset The recovered asset, address(0) for native BNB. Anyone can name any contract
    /// here, so a reader trusts this event only for an asset it already knows.
    /// @param amount The amount that left the invoice address.
    /// @param vault The invoice address.
    event AssetRecovered(
        bytes32 indexed invoiceId, address indexed payee, address indexed asset, uint256 amount, address vault
    );

    /// @notice The amount is zero, or the payee is zero, the factory, the vault implementation or the token.
    error InvalidTerms();
    /// @notice The invoice address holds none of the asset.
    error NothingToSettle();
    /// @notice `recover` was called with the invoice's own token. Use `settle` for it.
    error NotRecoverable();

    /// @dev Settlement record of one invoice id. Blocks are settlement blocks, never arrival times.
    struct Record {
        uint256 totalPaid;
        uint64 firstSettledBlock;
        uint64 lastSettledBlock;
        uint64 settlements;
    }

    mapping(bytes32 => Record) private _records;

    /// @notice Deploys the vault implementation, bound to this factory for good.
    constructor() {
        vaultImplementation = address(new InvoiceVault(address(this)));
    }

    /// @notice The identifier that commits every field of the terms, the chain id and this factory.
    /// @param t The terms.
    /// @return The invoice id.
    function invoiceId(Terms calldata t) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), t.token, t.payee, t.amount, t.expiry, t.refHash));
    }

    /// @notice The invoice address for the terms, whether or not a clone exists there yet.
    /// @param t The terms.
    /// @return The CREATE2 address of the clone. Changing any field of the terms changes it.
    function vaultOf(Terms calldata t) public view returns (address) {
        return Clones.predictDeterministicAddress(vaultImplementation, invoiceId(t), address(this));
    }

    /// @notice Moves the invoice address's whole balance of `t.token` to the committed payee and
    /// adds it to the record. Anyone may call, and may call again when more funds arrive.
    /// @dev Checks, effects, interactions: the record is written and `InvoiceSettled` is emitted
    /// before the clone is deployed (when the address has no code) and before the funds move, so
    /// the views show the new record inside any token or payee callback. The amount moved is
    /// exactly the balance that was read. The contract does not judge lateness.
    /// @param t The terms.
    /// @return swept The amount moved to the payee.
    function settle(Terms calldata t) external nonReentrant returns (uint256 swept) {
        (bytes32 id, address vault) = _validate(t);
        swept = _balanceOf(t.token, vault);
        if (swept == 0) revert NothingToSettle();

        _recordSettlement(t, id, vault, swept);

        _sweep(id, vault, t.token, t.payee, swept);
    }

    /// @notice Moves the invoice address's whole balance of an asset other than `t.token` to the
    /// committed payee. The record of the invoice does not change. Anyone may call.
    /// @dev A wrong token or stray native BNB at an invoice address is therefore not stuck, and
    /// can only go to the committed payee. Known exception: native BNB cannot be moved to a
    /// payee contract that refuses it.
    /// @param t The terms.
    /// @param asset The asset to move, address(0) for native BNB. Must differ from `t.token`.
    /// @return amount The amount moved to the payee.
    function recover(Terms calldata t, address asset) external nonReentrant returns (uint256 amount) {
        (bytes32 id, address vault) = _validate(t);
        if (asset == t.token) revert NotRecoverable();
        amount = _balanceOf(asset, vault);
        if (amount == 0) revert NothingToSettle();

        emit AssetRecovered(id, t.payee, asset, amount, vault);

        _sweep(id, vault, asset, t.payee, amount);
    }

    /// @notice The settlement record of an invoice id. Reads storage only, calls no token.
    /// @dev The record, the `previousSettledBlock` of each event and `settlements` form a chain
    /// that a reader can follow without a log query: fetch the receipts of `lastSettledBlock`,
    /// take the `InvoiceSettled` logs of the invoice, follow `previousSettledBlock`, and stop
    /// after `settlements` events, whose `amountSwept` sum to `totalPaid`.
    /// @param id The invoice id.
    /// @return totalPaid Sum of everything settled so far. Saturates at the maximum.
    /// @return firstSettledBlock Block of the first settle, 0 if none.
    /// @return lastSettledBlock Block of the latest settle, 0 if none.
    /// @return settlements Number of successful settles.
    function invoices(bytes32 id)
        external
        view
        returns (uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements)
    {
        Record storage r = _records[id];
        return (r.totalPaid, r.firstSettledBlock, r.lastSettledBlock, r.settlements);
    }

    /// @notice The status of the terms and the balance still waiting at the invoice address.
    /// @dev Calls `t.token` to read `pending`, with no gas cap, so the cost of this view is in
    /// the hands of the token. An on-chain consumer that only needs the settled amount uses
    /// `invoices(id)`, which reads storage only. Inside a token callback of a running settle,
    /// `totalPaid` already counts the amount in flight while `pending` is whatever the token
    /// reports at that moment.
    /// @param t The terms.
    /// @return status None, Partial, Paid or Overpaid, from the amount settled so far.
    /// @return totalPaid The amount settled so far.
    /// @return pending Balance of `t.token` at the invoice address, not settled yet.
    function statusOf(Terms calldata t) external view returns (Status status, uint256 totalPaid, uint256 pending) {
        totalPaid = _records[invoiceId(t)].totalPaid;
        status = _status(totalPaid, t.amount);
        pending = _balanceOf(t.token, vaultOf(t));
    }

    /// @dev Reverts for terms that cannot be settled and returns the invoice id and address.
    function _validate(Terms calldata t) private view returns (bytes32 id, address vault) {
        if (
            t.amount == 0 || t.payee == address(0) || t.payee == address(this) || t.payee == vaultImplementation
                || t.payee == t.token
        ) revert InvalidTerms();
        id = invoiceId(t);
        vault = Clones.predictDeterministicAddress(vaultImplementation, id, address(this));
    }

    /// @dev Adds `swept` to the record of the invoice and emits `InvoiceSettled`.
    function _recordSettlement(Terms calldata t, bytes32 id, address vault, uint256 swept) private {
        uint256 total;
        uint64 previousSettledBlock;
        {
            Record storage r = _records[id];
            previousSettledBlock = r.lastSettledBlock;
            unchecked {
                total = r.totalPaid + swept;
                // Saturate, so that an overflow can never keep funds at the invoice address.
                if (total < swept) total = type(uint256).max;
            }
            r.totalPaid = total;
            if (r.settlements == 0) r.firstSettledBlock = uint64(block.number);
            r.lastSettledBlock = uint64(block.number);
            r.settlements += 1;
        }
        emit InvoiceSettled(
            id,
            t.payee,
            t.token,
            t.amount,
            swept,
            total,
            _status(total, t.amount),
            t.expiry,
            t.refHash,
            vault,
            previousSettledBlock
        );
    }

    /// @dev Deploys the clone when the invoice address has no code, then moves the funds.
    function _sweep(bytes32 id, address vault, address asset, address to, uint256 amount) private {
        if (vault.code.length == 0) Clones.cloneDeterministic(vaultImplementation, id);
        InvoiceVault(payable(vault)).sweep(asset, to, amount);
    }

    /// @dev Balance of `asset` at `holder`; the native balance for address(0). A token call that
    /// fails or answers with fewer than 32 bytes counts as zero.
    function _balanceOf(address asset, address holder) private view returns (uint256 balance) {
        if (asset == address(0)) return holder.balance;
        (bool ok, bytes memory data) = asset.staticcall(abi.encodeCall(IERC20.balanceOf, (holder)));
        if (ok && data.length >= 32) balance = abi.decode(data, (uint256));
    }

    /// @dev Status of an invoice with `amount` due and `totalPaid` settled.
    function _status(uint256 totalPaid, uint256 amount) private pure returns (Status) {
        if (totalPaid == 0) return Status.None;
        if (totalPaid < amount) return Status.Partial;
        if (totalPaid == amount) return Status.Paid;
        return Status.Overpaid;
    }
}
