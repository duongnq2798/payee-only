// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title InvoiceVault
/// @notice Implementation behind the EIP-1167 clones that act as invoice addresses.
/// A vault holds funds and releases them only when the factory asks, and the factory always
/// names the payee committed in the terms that produced the vault address.
/// @dev A clone has no storage of its own and reads both immutables from this code.
contract InvoiceVault {
    using SafeERC20 for IERC20;

    /// @notice The only account allowed to call `sweep`.
    address public immutable factory;

    /// @dev Address of the implementation itself. Inside a clone `address(this)` differs from it.
    address private immutable _implementation;

    /// @notice `sweep` was called by an account other than the factory.
    error OnlyFactory();
    /// @notice The native BNB transfer to the recipient failed.
    error NativeTransferFailed();
    /// @notice Native BNB was sent to the implementation itself, which is not an invoice address.
    error NotAnInvoiceAddress();

    /// @param factory_ The factory that creates the clones and is allowed to sweep them.
    constructor(address factory_) {
        factory = factory_;
        _implementation = address(this);
    }

    /// @notice Accepts native BNB on a clone (an invoice address). Reverts on the implementation,
    /// because nothing could ever move BNB out of it.
    /// @dev Once a clone exists, receiving BNB runs this code through a delegatecall and costs
    /// about 2,700 gas of execution. A plain transfer with a gas limit of 21,000, or one that
    /// forwards only the 2,300 gas stipend, therefore reverts (the transfer bounces).
    receive() external payable {
        if (address(this) == _implementation) revert NotAnInvoiceAddress();
    }

    /// @notice Moves `amount` of `asset` held by this vault to `to`.
    /// @dev Only the factory may call. An ERC-20 goes through SafeERC20. Native BNB goes through
    /// a low-level call that forwards all gas and ignores the recipient's return data.
    /// @param asset The ERC-20 token to move, or address(0) for native BNB.
    /// @param to The recipient (the payee committed in the terms).
    /// @param amount The exact amount to move.
    function sweep(address asset, address to, uint256 amount) external {
        if (msg.sender != factory) revert OnlyFactory();
        if (asset == address(0)) {
            bool ok;
            assembly ("memory-safe") {
                ok := call(gas(), to, amount, 0, 0, 0, 0)
            }
            if (!ok) revert NativeTransferFailed();
        } else {
            IERC20(asset).safeTransfer(to, amount);
        }
    }
}
