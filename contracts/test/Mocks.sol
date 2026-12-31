// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {InvoiceFactory} from "../src/InvoiceFactory.sol";
import {Terms} from "../src/Terms.sol";

/// @dev Test-only contracts. Nothing here is used by the product.

contract MockToken is ERC20 {
    constructor() ERC20("Mock", "MCK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Holds a list of calls to try from inside a callback, and records what happened to each.
abstract contract Reenterer {
    struct Attempt {
        address target;
        bytes data;
    }

    Attempt[] internal _attempts;
    bool public ran;
    bool[] public succeeded;
    bytes4[] public errorSelector;

    function plan(address target, bytes calldata data) external {
        _attempts.push(Attempt({target: target, data: data}));
    }

    function attempts() external view returns (uint256) {
        return succeeded.length;
    }

    function _reenter() internal {
        if (ran || _attempts.length == 0) return;
        ran = true;
        for (uint256 i; i < _attempts.length; ++i) {
            (bool ok, bytes memory ret) = _attempts[i].target.call(_attempts[i].data);
            succeeded.push(ok);
            errorSelector.push(ret.length >= 4 ? bytes4(ret) : bytes4(0));
        }
    }
}

/// Token that runs its planned calls while it is being transferred.
contract ReentrantToken is ERC20, Reenterer {
    constructor() ERC20("Evil", "EVL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0)) _reenter();
        super._update(from, to, value);
    }
}

/// Native BNB payee that runs its planned calls from its receive hook.
contract ReentrantPayee is Reenterer {
    receive() external payable {
        _reenter();
    }
}

/// Reads the factory's views from inside a callback and keeps what it saw.
abstract contract ViewSpy {
    struct Seen {
        bool called;
        uint8 status;
        uint256 totalPaid;
        uint256 pending;
        uint64 firstSettledBlock;
        uint64 lastSettledBlock;
        uint64 settlements;
    }

    InvoiceFactory public spiedFactory;
    Terms public spiedTerms;

    function watch(InvoiceFactory f, Terms calldata t) external {
        spiedFactory = f;
        spiedTerms = t;
    }

    function _look() internal view returns (Seen memory s) {
        if (address(spiedFactory) == address(0)) return s;
        Terms memory t = spiedTerms;
        (InvoiceFactory.Status status, uint256 totalPaid, uint256 pending) = spiedFactory.statusOf(t);
        (uint256 total, uint64 first, uint64 last, uint64 n) = spiedFactory.invoices(spiedFactory.invoiceId(t));
        require(total == totalPaid, "views disagree");
        s = Seen({
            called: true,
            status: uint8(status),
            totalPaid: totalPaid,
            pending: pending,
            firstSettledBlock: first,
            lastSettledBlock: last,
            settlements: n
        });
    }
}

/// Native payee that looks at the views when the BNB arrives.
contract SpyPayee is ViewSpy {
    Seen public seen;
    uint256 public balanceAtCallback;

    receive() external payable {
        seen = _look();
        balanceAtCallback = address(this).balance;
    }
}

/// Token that looks at the views during a transfer, before and after it moves the balance.
contract SpyToken is ERC20, ViewSpy {
    Seen public seenBefore;
    Seen public seenAfter;

    constructor() ERC20("Spy", "SPY") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0)) seenBefore = _look();
        super._update(from, to, value);
        if (from != address(0)) seenAfter = _look();
    }
}

contract RejectingPayee {
    receive() external payable {
        revert("no");
    }
}

/// Pays with Solidity `transfer`, that is with the 2300 gas stipend only.
contract StipendSender {
    function pay(address payable to) external payable {
        to.transfer(msg.value);
    }
}

/// 1% of every transfer is burned.
contract FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// Reports one unit more than the holder can transfer.
contract OverReportingToken is ERC20 {
    constructor() ERC20("Over", "OVR") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function balanceOf(address who) public view override returns (uint256) {
        return super.balanceOf(who) + 1;
    }
}

/// Answers every call, `balanceOf` included, with 31 bytes.
contract ShortAnswerToken {
    fallback() external {
        assembly {
            mstore(0, not(0))
            return(0, 31)
        }
    }
}

/// `balanceOf` reverts.
contract RevertingBalanceToken {
    function balanceOf(address) external pure returns (uint256) {
        revert("no balance for you");
    }
}

/// Claims any balance and "transfers" without moving anything.
contract FakeBalanceToken {
    function balanceOf(address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

/// Reports a balance and burns every unit of gas it is given when asked to transfer.
contract GasBurnToken {
    function balanceOf(address) external pure returns (uint256) {
        return 1;
    }

    function transfer(address, uint256) external pure returns (bool) {
        assembly {
            invalid()
        }
    }
}

/// Reverts from `transfer` with `size` bytes of revert data.
contract RevertBombToken {
    uint256 public immutable size;

    constructor(uint256 size_) {
        size = size_;
    }

    function balanceOf(address) external pure returns (uint256) {
        return 1;
    }

    function transfer(address, uint256) external view returns (bool) {
        uint256 s = size;
        assembly {
            revert(0, s)
        }
    }
}

/// Native payee that returns `size` bytes from its receive path.
contract ReturnBombPayee {
    uint256 public immutable size;

    constructor(uint256 size_) {
        size = size_;
    }

    receive() external payable {
        uint256 s = size;
        assembly {
            return(0, s)
        }
    }
}

/// Calls a target with a fixed gas limit and reports the gas the call consumed.
contract GasProbe {
    function run(address target, bytes calldata data, uint256 gasLimit)
        external
        payable
        returns (bool ok, bytes memory ret, uint256 used)
    {
        uint256 g = gasleft();
        (ok, ret) = target.call{gas: gasLimit, value: msg.value}(data);
        used = g - gasleft();
    }
}

/// Token whose `transfer` answers false and moves nothing.
contract FalseReturningToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// Token whose `transfer` moves the balance and returns no data at all.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

/// `balanceOf` answers with 64 bytes: the balance, then a second word that must be ignored.
contract LongAnswerToken {
    mapping(address => uint256) public held;

    function mint(address to, uint256 amount) external {
        held[to] += amount;
    }

    function balanceOf(address who) external view returns (uint256, uint256) {
        return (held[who], type(uint256).max);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        held[msg.sender] -= amount;
        held[to] += amount;
        return true;
    }
}

/// Reports the balance it was told and "transfers" without moving anything.
contract ClaimToken {
    uint256 public claim;

    function set(uint256 claim_) external {
        claim = claim_;
    }

    function balanceOf(address) external view returns (uint256) {
        return claim;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

/// `balanceOf` needs 400,000 gas.
contract SlowToken {
    function balanceOf(address) external view returns (uint256) {
        uint256 g = gasleft();
        while (g - gasleft() < 400_000) {}
        return 7;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }
}

/// Payee contract that hands everything to whoever asks.
contract OpenPayee {
    function take(ERC20 token) external {
        token.transfer(msg.sender, token.balanceOf(address(this)));
    }
}

contract MockNft is ERC721 {
    constructor() ERC721("Mock NFT", "MNFT") {}

    function mint(address to, uint256 id) external {
        _mint(to, id);
    }
}

contract MockMultiToken is ERC1155 {
    constructor() ERC1155("") {}

    function mint(address to, uint256 id, uint256 amount) external {
        _mint(to, id, amount, "");
    }
}
