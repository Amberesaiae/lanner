// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IdentityRegistry — minimal ERC-8004-style agent identity.
/// @notice QDay's official ERC-8004 registry is not open for this challenge,
///         so SpritePay self-deploys this small equivalent: registering mints
///         an incrementing agentId bound to the registering wallet.
contract IdentityRegistry {
    error AgentNotFound();

    event AgentRegistered(uint256 indexed agentId, address indexed wallet, string metadataURI);

    uint256 private _nextAgentId = 1;

    mapping(uint256 => address) private _owners;
    mapping(uint256 => string) private _metadataURIs;
    mapping(address => uint256) private _agentIdOfWallet;

    /// @notice Register msg.sender as an agent; returns the new agentId.
    function register(string calldata metadataURI) external returns (uint256 agentId) {
        agentId = _nextAgentId++;
        _owners[agentId] = msg.sender;
        _metadataURIs[agentId] = metadataURI;
        _agentIdOfWallet[msg.sender] = agentId;
        emit AgentRegistered(agentId, msg.sender, metadataURI);
    }

    function ownerOf(uint256 agentId) external view returns (address) {
        address owner = _owners[agentId];
        if (owner == address(0)) revert AgentNotFound();
        return owner;
    }

    /// @notice The wallet that registered (and controls) this agent identity.
    function agentWallet(uint256 agentId) external view returns (address) {
        address wallet = _owners[agentId];
        if (wallet == address(0)) revert AgentNotFound();
        return wallet;
    }

    function metadataURI(uint256 agentId) external view returns (string memory) {
        if (_owners[agentId] == address(0)) revert AgentNotFound();
        return _metadataURIs[agentId];
    }

    function agentIdOf(address wallet) external view returns (uint256) {
        return _agentIdOfWallet[wallet];
    }

    /// @notice Resolver-style check: is this wallet a registered agent?
    function isRegisteredAgent(address wallet) external view returns (bool) {
        return _agentIdOfWallet[wallet] != 0;
    }
}
