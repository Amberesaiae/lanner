// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayeeProofs} from "../src/PayeeProofs.sol";
import {SpritePayRouterV2} from "../src/SpritePayRouterV2.sol";

/// @notice Deploys PayeeProofs and SpritePayRouterV2 against the EXISTING PayeeRegistry and token.
///         Defaults are the chain-44005 addresses from deployments/44005.json; override with
///         REGISTRY / TOKEN env vars. See docs/plan/V2-DEPLOY.md.
contract DeployV2 is Script {
    address internal constant REGISTRY_44005 = 0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed;
    address internal constant TOKEN_44005 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (PayeeProofs proofs, SpritePayRouterV2 router) {
        address registry = vm.envOr("REGISTRY", REGISTRY_44005);
        address token = vm.envOr("TOKEN", TOKEN_44005);
        require(registry.code.length > 0, "REGISTRY has no code on this chain");
        require(token.code.length > 0, "TOKEN has no code on this chain");

        vm.startBroadcast();
        proofs = new PayeeProofs(registry);
        router = new SpritePayRouterV2(token, registry);
        vm.stopBroadcast();

        require(address(proofs.registry()) == registry, "proofs wiring");
        require(address(router.token()) == token && address(router.registry()) == registry, "router wiring");
        console2.log("PayeeProofs       ", address(proofs));
        console2.log("SpritePayRouterV2 ", address(router));
        console2.log("Registry          ", registry);
        console2.log("Token             ", token);
    }
}
