// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockSmartWallet} from "./MockSmartWallet.sol";

/// @notice Test-only CREATE2 factory, like the factories of counterfactual smart wallets (ERC-6492).
contract MockSmartWalletFactory {
    function deploy(address owner, bytes32 salt) external returns (address wallet) {
        wallet = address(new MockSmartWallet{salt: salt}(owner));
    }

    function predict(address owner, bytes32 salt) external view returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(bytes1(0xff), address(this), salt, keccak256(abi.encodePacked(type(MockSmartWallet).creationCode, abi.encode(owner))))
        );
        return address(uint160(uint256(h)));
    }

    /// @dev For tests: a "factory" call that tries to re-enter whatever it is pointed at.
    function callInto(address target, bytes calldata data) external {
        (bool ok,) = target.call(data);
        require(ok, "reentry refused");
    }
}
