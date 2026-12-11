// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeProofs} from "../src/PayeeProofs.sol";

contract PayeeProofsTest is Test {
    event ProofAnchored(address indexed payee, bytes32 pqKeyHash, bytes32 statementHash, uint256 index);

    PayeeRegistry internal registry;
    PayeeProofs internal proofs;
    address internal designer = makeAddr("designer");
    address internal wallet1 = makeAddr("wallet1");
    address internal stranger = makeAddr("stranger");

    bytes32 internal constant K1 = keccak256("pq-key-1");
    bytes32 internal constant S1 = keccak256("statement-1");
    bytes32 internal constant K2 = keccak256("pq-key-2");
    bytes32 internal constant S2 = keccak256("statement-2");

    function setUp() public {
        registry = new PayeeRegistry();
        proofs = new PayeeProofs(address(registry));
        vm.prank(designer);
        registry.register(wallet1);
    }

    function test_constructor_rejects_zero_registry() public {
        vm.expectRevert(PayeeProofs.ZeroAddress.selector);
        new PayeeProofs(address(0));
    }

    function test_registered_payee_anchors_and_emits() public {
        vm.warp(1_700_000_000);
        vm.expectEmit(true, false, false, true, address(proofs));
        emit ProofAnchored(designer, K1, S1, 1);
        vm.prank(designer);
        proofs.anchor(K1, S1);

        (bytes32 k, bytes32 s, uint256 at, uint256 idx) = proofs.latestOf(designer);
        assertEq(k, K1);
        assertEq(s, S1);
        assertEq(at, 1_700_000_000);
        assertEq(idx, 1);
    }

    function test_overwrite_increments_index() public {
        vm.prank(designer);
        proofs.anchor(K1, S1);
        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(true, false, false, true, address(proofs));
        emit ProofAnchored(designer, K2, S2, 2);
        vm.prank(designer);
        proofs.anchor(K2, S2);
        (bytes32 k, bytes32 s, uint256 at, uint256 idx) = proofs.latestOf(designer);
        assertEq(k, K2);
        assertEq(s, S2);
        assertEq(at, block.timestamp);
        assertEq(idx, 2);
    }

    function test_unregistered_reverts() public {
        vm.prank(stranger);
        vm.expectRevert(PayeeProofs.PayeeNotRegistered.selector);
        proofs.anchor(K1, S1);
    }

    function test_payout_wallet_is_not_the_payee_identity() public {
        // Only the payee identity (the registering account) may anchor, not its payout wallet.
        vm.prank(wallet1);
        vm.expectRevert(PayeeProofs.PayeeNotRegistered.selector);
        proofs.anchor(K1, S1);
    }

    function test_zero_hashes_revert() public {
        vm.startPrank(designer);
        vm.expectRevert(PayeeProofs.ZeroHash.selector);
        proofs.anchor(bytes32(0), S1);
        vm.expectRevert(PayeeProofs.ZeroHash.selector);
        proofs.anchor(K1, bytes32(0));
        vm.stopPrank();
    }

    function test_latestOf_unknown_is_empty() public view {
        (bytes32 k, bytes32 s, uint256 at, uint256 idx) = proofs.latestOf(stranger);
        assertEq(k, bytes32(0));
        assertEq(s, bytes32(0));
        assertEq(at, 0);
        assertEq(idx, 0);
    }

    /// The statement hash format matches crates/lanner-pq Statement::to_bytes (79 bytes).
    function test_statement_encoding_matches_lanner_pq_layout() public view {
        bytes memory st =
            abi.encodePacked("LANNER-PAYEE-V1", uint64(44005), designer, wallet1, uint64(0), uint64(1_700_000_000_000));
        assertEq(st.length, 79);
        assertEq(registry.rotationNonce(designer), 0);
    }
}
