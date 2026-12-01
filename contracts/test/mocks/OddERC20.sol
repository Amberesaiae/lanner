// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Test-only tokens that break the ERC-20 "returns bool" convention, to prove the router copes (F-3).
///         Mode.NoReturn: like USDT, transferFrom returns nothing. Mode.ReturnsFalse: returns false without moving.
contract OddERC20 {
    enum Mode { NoReturn, ReturnsFalse }

    Mode public immutable mode;
    string public constant symbol = "ODD";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    error InsufficientBalance();
    error InsufficientAllowance();

    constructor(Mode mode_) {
        mode = mode_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    /// @dev Declared without a return value so the ABI matches a USDT-style token.
    function transferFrom(address from, address to, uint256 amount) external {
        if (mode == Mode.ReturnsFalse) {
            assembly {
                mstore(0, 0)
                return(0, 32)
            }
        }
        if (allowance[from][msg.sender] < amount) revert InsufficientAllowance();
        if (balanceOf[from] < amount) revert InsufficientBalance();
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}
