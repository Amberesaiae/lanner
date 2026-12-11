// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PayeeRegistry} from "./PayeeRegistry.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title SpritePayRouterV2 — SpritePayRouter (v1, unchanged copy) plus destination pinning.
/// @notice v2 adds `payTo(..., expectedWallet)`: the payer pins the payout wallet they were quoted;
///         if the registry's wallet changed in between (rotation or finalised recovery) the payment
///         reverts with WalletChanged instead of going to a wallet the payer never saw. The
///         destination is still read from the registry; expectedWallet is only a check.
///         v1 source (SpritePayRouter.sol) is left byte-identical to the verified deployment.
///
/// v1 notes:
/// @notice The destination of every payment is read from PayeeRegistry at
///         execution time. There is deliberately no `to` parameter anywhere:
///         redirecting a payment is not blocked, it is unexpressible.
///         The router never holds funds — it pulls from the owner straight
///         to the payee's registered wallet in one transferFrom.
contract SpritePayRouterV2 {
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
    error PayeeNotApproved();
    error WalletChanged(address expected, address actual);

    // ── Events ──────────────────────────────────────────────────────────────
    event IntentSet(address indexed owner, address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry);
    event IntentCleared(address indexed owner);
    event Paid(bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy);
    event PaidTo(
        bytes32 indexed invoiceId, address indexed payee, address indexed wallet, uint256 amount, address paidBy
    );
    event OwnerPauseSet(address indexed owner, bool paused);
    event PayeeApprovalSet(address indexed owner, address indexed payee, bool approved);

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
    mapping(address => mapping(address => bool)) private _approvedPayees; // owner => payee => approved

    constructor(address token_, address registry_) {
        if (token_ == address(0) || registry_ == address(0)) revert ZeroAddress();
        token = IERC20(token_);
        registry = PayeeRegistry(registry_);
    }

    // ── Intent ──────────────────────────────────────────────────────────────

    /// @notice Set or replace msg.sender's agent spending intent.
    function setIntent(address agent, uint256 maxPerInvoice, uint256 maxPerDay, uint256 expiry) external {
        if (agent == address(0)) revert ZeroAddress();
        _intents[msg.sender] =
            Intent({agent: agent, maxPerInvoice: maxPerInvoice, maxPerDay: maxPerDay, expiry: expiry, exists: true});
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

    // ── Approved payees ─────────────────────────────────────────────────────
    // The agent may only pay payees the owner has approved. A person approves a payee either
    // explicitly or by paying them once themself, so a stolen agent key can't invent new payees.

    function approvePayee(address payee) external {
        if (payee == address(0)) revert ZeroAddress();
        _approvedPayees[msg.sender][payee] = true;
        emit PayeeApprovalSet(msg.sender, payee, true);
    }

    function revokePayee(address payee) external {
        _approvedPayees[msg.sender][payee] = false;
        emit PayeeApprovalSet(msg.sender, payee, false);
    }

    function isApprovedPayee(address owner, address payee) external view returns (bool) {
        return _approvedPayees[owner][payee];
    }

    // ── Pay ─────────────────────────────────────────────────────────────────

    /// @notice Pay `amount` of tUSD8 for `invoiceId` to `payee`'s REGISTERED
    ///         wallet. Callable by the owner themself or their intent's agent.
    ///         `owner` names whose intent, allowance and caps apply — an
    ///         agent-initiated payment is impossible to attribute without it.
    ///         There is intentionally no destination parameter.
    function pay(address owner, bytes32 invoiceId, address payee, uint256 amount) external {
        _pay(owner, invoiceId, payee, amount, address(0));
    }

    /// @notice Same as `pay`, but reverts WalletChanged unless the payee's registered payout
    ///         wallet is still `expectedWallet` (the one shown at quote time). Emits Paid and PaidTo.
    ///         expectedWallet == 0 reverts ZeroAddress (0 is the internal "no pin" marker).
    function payTo(address owner, bytes32 invoiceId, address payee, uint256 amount, address expectedWallet) external {
        if (expectedWallet == address(0)) revert ZeroAddress();
        _pay(owner, invoiceId, payee, amount, expectedWallet);
    }

    function _pay(address owner, bytes32 invoiceId, address payee, uint256 amount, address expectedWallet) private {
        Intent storage intent = _intents[owner];
        if (!intent.exists) revert IntentNotFound();
        if (msg.sender != owner && msg.sender != intent.agent) revert NotAuthorized();
        if (_paused[owner]) revert OwnerPaused();
        if (block.timestamp > intent.expiry) revert IntentExpired();
        if (amount == 0) revert ZeroAmount();
        if (amount > intent.maxPerInvoice) revert ExceedsPerInvoiceCap(amount, intent.maxPerInvoice);
        if (!registry.isRegistered(payee)) revert PayeeNotRegistered();
        bool byOwner = msg.sender == owner;
        if (!byOwner && !_approvedPayees[owner][payee]) revert PayeeNotApproved();
        if (_paidInvoices[owner][invoiceId]) revert InvoiceAlreadyPaid();

        uint256 dayIndex = block.timestamp / 1 days;
        uint256 spent = _spentOnDay[owner][dayIndex];
        if (spent + amount > intent.maxPerDay) {
            revert ExceedsDailyCap(amount, intent.maxPerDay - spent);
        }

        address destination = registry.payoutWalletOf(payee);
        if (expectedWallet != address(0) && destination != expectedWallet) {
            revert WalletChanged(expectedWallet, destination);
        }

        // Effects before interaction.
        _paidInvoices[owner][invoiceId] = true;
        _spentOnDay[owner][dayIndex] = spent + amount;
        if (byOwner && !_approvedPayees[owner][payee]) {
            // The owner paying a payee themself is the human approval of that payee.
            _approvedPayees[owner][payee] = true;
            emit PayeeApprovalSet(owner, payee, true);
        }
        emit Paid(invoiceId, payee, destination, amount, msg.sender);
        if (expectedWallet != address(0)) emit PaidTo(invoiceId, payee, destination, amount, msg.sender);

        // The router never holds funds: owner -> registered wallet, directly.
        _safeTransferFrom(owner, destination, amount);
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /// @dev transferFrom that works with tokens returning `true`, nothing (USDT-style) or reverting (F-3).
    ///      A `false` return, a call to an address with no code, or a revert all fail the payment;
    ///      the token's own revert reason is passed through so callers see why.
    function _safeTransferFrom(address from, address to, uint256 amount) private {
        (bool ok, bytes memory ret) =
            address(token).call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
        if (!ok) {
            if (ret.length > 0) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
            revert TransferFailed();
        }
        if (ret.length == 0) {
            if (address(token).code.length == 0) revert TransferFailed();
        } else if (ret.length != 32 || !abi.decode(ret, (bool))) {
            revert TransferFailed();
        }
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function isPaid(address owner, bytes32 invoiceId) external view returns (bool) {
        return _paidInvoices[owner][invoiceId];
    }

    function spentToday(address owner) external view returns (uint256) {
        return _spentOnDay[owner][block.timestamp / 1 days];
    }
}
