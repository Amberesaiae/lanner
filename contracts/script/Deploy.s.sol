// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {SpritePayRouter} from "../src/SpritePayRouter.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";

/// @notice Deploys SpritePay to Aevum Testnet (or any chain) and verifies on Blockscout in one go.
///
///   TOKEN=$(jq -r .token.address ../deployments/44005.json) \
///   forge script script/Deploy.s.sol:Deploy \
///     --rpc-url "$RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast \
///     --verify --verifier blockscout --verifier-url "$VERIFIER_URL"
///
/// TOKEN (the payment token's address on the target chain) is required.
contract Deploy is Script {
    function run() external returns (PayeeRegistry registry, SpritePayRouter router, IdentityRegistry identities) {
        address token = vm.envAddress("TOKEN");
        require(token.code.length > 0, "TOKEN has no code on this chain");

        vm.startBroadcast();
        registry = new PayeeRegistry();
        router = new SpritePayRouter(token, address(registry));
        identities = new IdentityRegistry();
        vm.stopBroadcast();

        require(address(router.token()) == token && address(router.registry()) == address(registry), "router wiring");
        console2.log("PayeeRegistry   ", address(registry));
        console2.log("SpritePayRouter ", address(router));
        console2.log("IdentityRegistry", address(identities));
        console2.log("Token           ", token);
    }
}
