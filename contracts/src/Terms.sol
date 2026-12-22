// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @notice Committed terms of an invoice. The reference text and the salt never go on chain;
/// only `refHash = keccak256(abi.encodePacked(salt, bytes(reference)))` does.
/// @param token ERC-20 token address, or address(0) for native BNB.
/// @param payee Address that receives the funds. Not zero, not the factory, not the vault
/// implementation and not the token.
/// @param amount Amount due in token base units. Must be greater than zero.
/// @param expiry Unix seconds. Committed and emitted, never enforced on chain.
/// @param refHash Salted hash of the human readable reference.
struct Terms {
    address token;
    address payee;
    uint256 amount;
    uint64 expiry;
    bytes32 refHash;
}
