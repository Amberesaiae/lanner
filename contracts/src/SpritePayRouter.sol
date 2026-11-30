// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PayeeRegistry} from "./PayeeRegistry.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title SpritePayRouter — payments with NO destination parameter.
/// @notice The destination of every payment is read from PayeeRegistry at
///         execution time. There is deliberately no `to` parameter anywhere:
///         redirecting a payment is not blocked, it is unexpressible.
///         The router never holds funds — it pulls from the owner straight
///         to the payee's registered wallet in one transferFrom.
contract SpritePayRouter {
    // ── Errors ──────────────────────────────────────────────────────────────
    error IntentNotFound();
    error IntentExpired();
    error NotAuthorized();
    error OwnerPaused();
    error PayeeNotRegistered();
    error ZeroAmount();
    error ExceedsPerInvoiceCap(uint256 amount, uint256 cap);
    error ExceedsDailyCap(uint256 amount, uint256 remaining);
    error InvoiceAlreadyPaid();
    error TransferFailed();
    error ZeroAddress();

    // ── Events ──────────────────────────────────────────────────────────────
    event IntentSet(address indexed owner, address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry);
    event IntentCleared(address indexed owner);
    event Paid(
        bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy
    );
    event OwnerPauseSet(address indexed owner, bool paused);

    // ── Storage ─────────────────────────────────────────────────────────────
    struct Intent {
        address agent;
        uint256 maxPerInvoice;
        uint256 maxPerDay;
        uint256 expiry;
        bool exists;
    }

    IERC20 public immutable token;
    PayeeRegistry public immutable registry;

    mapping(address => Intent) private _intents; // owner => intent
    mapping(address => bool) private _paused; // owner => paused
    mapping(address => mapping(bytes32 => bool)) private _paidInvoices; // owner => invoiceId => paid
    mapping(address => mapping(uint256 => uint256)) private _spentOnDay; // owner => dayIndex => spent

    constructor(address token_, address registry_) {
        if (token_ == address(0) || registry_ == address(0)) revert ZeroAddress();
        token = IERC20(token_);
        registry = PayeeRegistry(registry_);
    }

    // ── Intent ──────────────────────────────────────────────────────────────

    /// @notice Set or replace msg.sender's agent spending intent.
    function setIntent(address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry) external {
        if (agent == address(0)) revert ZeroAddress();
        _intents[msg.sender] = Intent({
            agent: agent,
            maxPerInvoice: maxPerInvoice,
            maxPerDay: maxPerDay,
            expiry: expiry,
            exists: true
        });
        emit IntentSet(msg.sender, agent, maxPerInvoice, maxPerDay, expiry);
    }

    function clearIntent() external {
        delete _intents[msg.sender];
        emit IntentCleared(msg.sender);
    }

    function intentOf(address owner)
        external
        view
        returns (address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry, bool exists)
    {
        Intent storage i = _intents[owner];
        return (i.agent, i.maxPerInvoice, i.maxPerDay, i.expiry, i.exists);
    }

    // ── Pause ───────────────────────────────────────────────────────────────

    function pause() external {
        _paused[msg.sender] = true;
        emit OwnerPauseSet(msg.sender, true);
    }

    function unpause() external {
        _paused[msg.sender] = false;
        emit OwnerPauseSet(msg.sender, false);
    }

    function isPaused(address owner) external view returns (bool) {
        return _paused[owner];
    }

    // ── Pay ─────────────────────────────────────────────────────────────────

    /// @notice Pay `amount` of tUSD8 for `invoiceId` to `payee`'s REGISTERED
    ///         wallet. Callable by the owner themself or their intent's agent.
    ///         `owner` names whose intent, allowance and caps apply — an
    ///         agent-initiated payment is impossible to attribute without it.
    ///         There is intentionally no destination parameter.
    function pay(address owner, bytes32 invoiceId, address payee, uint256 amount) external {
        Intent storage intent = _intents[owner];
        if (!intent.exists) revert IntentNotFound();
        if (msg.sender != owner && msg.sender != intent.agent) revert NotAuthorized();
        if (_paused[owner]) revert OwnerPaused();
        if (block.timestamp > intent.expiry) revert IntentExpired();
        if (amount == 0) revert ZeroAmount();
        if (amount > intent.maxPerInvoice) revert ExceedsPerInvoiceCap(amount, intent.maxPerInvoice);
        if (!registry.isRegistered(payee)) revert PayeeNotRegistered();
        if (_paidInvoices[owner][invoiceId]) revert InvoiceAlreadyPaid();

        uint256 dayIndex = block.timestamp / 1 days;
        uint256 spent = _spentOnDay[owner][dayIndex];
        if (spent + amount > intent.maxPerDay) {
            revert ExceedsDailyCap(amount, intent.maxPerDay - spent);
        }

        address destination = registry.payoutWalletOf(payee);

        // Effects before interaction.
        _paidInvoices[owner][invoiceId] = true;
        _spentOnDay[owner][dayIndex] = spent + amount;

        // The router never holds funds: owner -> registered wallet, directly.
        if (!token.transferFrom(owner, destination, amount)) revert TransferFailed();

        emit Paid(invoiceId, payee, destination, amount, msg.sender);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function isPaid(address owner, bytes32 invoiceId) external view returns (bool) {
        return _paidInvoices[owner][invoiceId];
    }

    function spentToday(address owner) external view returns (uint256) {
        return _spentOnDay[owner][block.timestamp / 1 days];
    }
}
