// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {SpritePayRouter} from "../src/SpritePayRouter.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";

/// @notice Deploys SpritePay to Aevum Testnet (or any chain) and verifies on Blockscout in one go.
///
///   forge script script/Deploy.s.sol:Deploy \
///     --rpc-url https://rpc-test.qday.info --private-key $DEPLOYER_PRIVATE_KEY --broadcast \
///     --verify --verifier blockscout --verifier-url https://explorer-test.qday.info/api
///
/// TOKEN defaults to the challenge's tUSD8; set TOKEN to override.
contract Deploy is Script {
    address internal constant TUSD8_AEVUM = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (PayeeRegistry registry, SpritePayRouter router, IdentityRegistry identities) {
        address token = vm.envOr("TOKEN", TUSD8_AEVUM);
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
