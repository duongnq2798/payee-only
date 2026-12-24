// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title OneItem
/// @notice Example, not audited. A collection with one NFT, made for one run of LockedSale. It has
/// no owner, no mint function and no pause: after the deployment only the holder can move the item.
contract OneItem is ERC721 {
    uint256 public constant TOKEN_ID = 1;

    /// @param holder Gets the item. Not msg.sender: the contract is deployed through the deterministic
    /// CREATE2 deployer, so that its address is known in advance.
    constructor(address holder) ERC721("Locked Sale Example", "LOCKEDSALE") {
        _mint(holder, TOKEN_ID);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return
            'data:application/json;utf8,{"name":"Item 1","description":"Example item of a locked sale. It has no value."}';
    }
}
