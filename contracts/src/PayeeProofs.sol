// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PayeeRegistry} from "./PayeeRegistry.sol";

/// @title PayeeProofs — on-chain anchor for a post-quantum (ML-DSA-65) payee confirmation.
/// @notice A registered payee signs the canonical statement (see crates/lanner-pq):
///
///     "LANNER-PAYEE-V1" || chainId (u64 BE) || payee (20 B) || payoutWallet (20 B)
///       || nonce (u64 BE, registry rotationNonce) || issuedAt ms (u64 BE)      = 79 bytes
///
///         with ML-DSA-65, then sends `anchor(keccak256(pqPublicKey), keccak256(statement))`
///         from the payee identity. msg.sender is the ECDSA half; the hashes bind the PQ half.
///         Verification of the ML-DSA signature happens off-chain. No admin, no upgrade, no funds.
contract PayeeProofs {
    error ZeroAddress();
    error PayeeNotRegistered();
    error ZeroHash();

    event ProofAnchored(address indexed payee, bytes32 pqKeyHash, bytes32 statementHash, uint256 index);

    struct Anchor {
        bytes32 pqKeyHash;
        bytes32 statementHash;
        uint64 anchoredAt;
        uint64 index; // 1-based count of anchors by this payee; 0 = none
    }

    PayeeRegistry public immutable registry;
    mapping(address => Anchor) private _latest;

    constructor(address registry_) {
        if (registry_ == address(0)) revert ZeroAddress();
        registry = PayeeRegistry(registry_);
    }

    /// @notice Anchor (or replace) msg.sender's latest PQ confirmation.
    function anchor(bytes32 pqKeyHash, bytes32 statementHash) external {
        if (!registry.isRegistered(msg.sender)) revert PayeeNotRegistered();
        if (pqKeyHash == bytes32(0) || statementHash == bytes32(0)) revert ZeroHash();
        uint64 index = _latest[msg.sender].index + 1;
        _latest[msg.sender] = Anchor({
            pqKeyHash: pqKeyHash, statementHash: statementHash, anchoredAt: uint64(block.timestamp), index: index
        });
        emit ProofAnchored(msg.sender, pqKeyHash, statementHash, index);
    }

    /// @notice The latest anchor for `payee`; index == 0 means never anchored.
    function latestOf(address payee)
        external
        view
        returns (bytes32 pqKeyHash, bytes32 statementHash, uint256 anchoredAt, uint256 index)
    {
        Anchor storage a = _latest[payee];
        return (a.pqKeyHash, a.statementHash, a.anchoredAt, a.index);
    }
}
