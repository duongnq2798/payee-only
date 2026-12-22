// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @dev Reads a transaction receipt out of the answer of
/// `vm.rpc("eth_getTransactionReceipt", ...)`.
///
/// Layout, observed with forge 1.5.1 against anvil and against a public BNB Chain node: the
/// cheatcode returns `0x20` followed by the ABI encoding of a tuple with one member for every key
/// of the JSON receipt, the keys in alphabetical order, without the key names. Hex strings are
/// `bytes` members. The declared return type `bytes` of `vm.rpc` does not describe this answer, so
/// the caller passes the raw return data of the call.
///
/// Nodes do not send the same set of keys (anvil adds `blockTimestamp`, blob transactions add
/// `blobGasPrice` and `blobGasUsed`), so the members are not read at fixed positions:
/// - the last members of a receipt are `status`, `to`, `transactionHash`, `transactionIndex`,
///   `type`, so the first three are counted from the end;
/// - `blockNumber` follows `blockHash`, which is the first member of 32 bytes.
/// `transactionHash` must equal the hash that was asked for. An answer with another layout fails
/// one of these checks and the call reverts.
library ReceiptData {
    struct Receipt {
        uint256 status;
        address to; // address(0) for a contract creation
        uint256 blockNumber;
    }

    string private constant NO_RECEIPT = "no receipt for this transaction hash at this node";
    string private constant LAYOUT = "the receipt answer of the node does not have the expected layout";

    /// @param answer Raw return data of the cheatcode call.
    /// @param transactionHash The hash that was asked for.
    function decode(bytes memory answer, bytes32 transactionHash) internal pure returns (Receipt memory r) {
        require(answer.length >= 96 && _word(answer, 0) == 32, LAYOUT);
        // The first member of a receipt is dynamic, so its offset is the size of the tuple head.
        // For an unknown hash the node answers null, which leaves no tuple of this size.
        uint256 head = _word(answer, 32);
        require(head >= 7 * 32 && head % 32 == 0, NO_RECEIPT);
        uint256 members = head / 32;

        (uint256 at, uint256 len) = _member(answer, head, members - 3);
        require(len == 32 && bytes32(_word(answer, at)) == transactionHash, LAYOUT);

        (at, len) = _member(answer, head, members - 5);
        require(len == 1, LAYOUT);
        r.status = _number(answer, at, len);

        (at, len) = _member(answer, head, members - 4);
        if (len == 20) {
            r.to = address(uint160(_number(answer, at, len)));
        } else {
            require(len == 32 && _word(answer, at) == 0, LAYOUT); // null: contract creation
        }

        uint256 blockHashAt;
        while (true) {
            (, len) = _member(answer, head, blockHashAt);
            if (len == 32) break;
            require(++blockHashAt < 3, LAYOUT);
        }
        (at, len) = _member(answer, head, blockHashAt + 1);
        require(len != 0 && len <= 8, LAYOUT);
        r.blockNumber = _number(answer, at, len);
    }

    /// @dev Position and length of the content of a `bytes` member of the tuple.
    function _member(bytes memory answer, uint256 head, uint256 index) private pure returns (uint256 at, uint256 len) {
        uint256 offset = _word(answer, 32 + 32 * index);
        require(offset >= head && offset < answer.length, LAYOUT);
        len = _word(answer, 32 + offset);
        require(len <= answer.length, LAYOUT);
        at = 64 + offset;
        require(at + len <= answer.length, LAYOUT);
    }

    /// @dev Big-endian value of `len` (1..32) bytes at `at`.
    function _number(bytes memory answer, uint256 at, uint256 len) private pure returns (uint256) {
        return _word(answer, at) >> (8 * (32 - len));
    }

    function _word(bytes memory answer, uint256 at) private pure returns (uint256 w) {
        require(at + 32 <= answer.length, LAYOUT);
        assembly ("memory-safe") {
            w := mload(add(add(answer, 0x20), at))
        }
    }
}
