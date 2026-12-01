// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PayeeRegistry — the chain of custody for payout wallets.
/// @notice A payee's payout wallet can only be changed by a signature from the
///         CURRENT payout wallet (rotation), or through a 72-hour public
///         recovery that the current wallet can veto. Nobody else — not the
///         payer, not an agent, not an attacker — can redirect where a payee
///         gets paid.
contract PayeeRegistry {
    // ── Errors ──────────────────────────────────────────────────────────────
    error AlreadyRegistered();
    error NotRegistered();
    error ZeroAddress();
    error InvalidSignature();
    error NoPendingRecovery();
    error RecoveryTooEarly(uint256 executableAt);
    error NotCurrentWallet();
    error NotPayee();
    error RecoveryPending();

    // ── Events ──────────────────────────────────────────────────────────────
    event Registered(address indexed payee, address payoutWallet);
    event Rotated(address indexed payee, address oldWallet, address newWallet);
    event RecoveryRequested(address indexed payee, address newWallet, uint256 executableAt);
    event Vetoed(address indexed payee);
    event RecoveryFinalized(address indexed payee, address newWallet);

    // ── Constants / immutables ──────────────────────────────────────────────
    uint256 public constant RECOVERY_DELAY = 72 hours;

    bytes32 private constant _ROTATE_TYPEHASH =
        keccak256("Rotate(address payee,address newWallet,uint256 nonce)");
    bytes32 private immutable _domainSeparator;
    /// @dev ERC-1271: `isValidSignature(bytes32,bytes)` selector, returned by a contract wallet that approves.
    bytes4 private constant _ERC1271_MAGIC = 0x1626ba7e;
    /// @dev secp256k1n / 2: signatures with a larger `s` are the malleable twin of a valid one (F-4).
    uint256 private constant _HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    // ── Storage ─────────────────────────────────────────────────────────────
    struct PayeeRecord {
        address payoutWallet;
        uint256 lastChangedAt;
        uint256 nonce;
        bool registered;
    }

    struct Recovery {
        address newWallet;
        uint256 executableAt;
        bool pending;
    }

    mapping(address => PayeeRecord) private _payees;
    mapping(address => Recovery) private _recoveries;

    constructor() {
        _domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("PayeeRegistry")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    // ── Registration ────────────────────────────────────────────────────────

    /// @notice Register msg.sender as a payee with an initial payout wallet.
    function register(address payoutWallet) external {
        if (payoutWallet == address(0)) revert ZeroAddress();
        PayeeRecord storage rec = _payees[msg.sender];
        if (rec.registered) revert AlreadyRegistered();
        rec.payoutWallet = payoutWallet;
        rec.lastChangedAt = block.timestamp;
        rec.nonce = 0;
        rec.registered = true;
        emit Registered(msg.sender, payoutWallet);
    }

    // ── Rotation (signed by the CURRENT payout wallet) ──────────────────────

    /// @notice Change msg.sender's payout wallet. `signature` must be an
    ///         EIP-712 signature by the current payout wallet over
    ///         (payee, newWallet, nonce). Anyone else's signature reverts.
    ///         A smart-contract payout wallet (Safe, account-abstraction wallet)
    ///         approves through ERC-1271 `isValidSignature` instead.
    function rotate(address newWallet, bytes calldata signature) external {
        if (newWallet == address(0)) revert ZeroAddress();
        PayeeRecord storage rec = _payees[msg.sender];
        if (!rec.registered) revert NotRegistered();

        bytes32 digest = rotationDigest(msg.sender, newWallet, rec.nonce);
        if (!_isValidSignature(rec.payoutWallet, digest, signature)) revert InvalidSignature();

        address oldWallet = rec.payoutWallet;
        rec.payoutWallet = newWallet;
        rec.lastChangedAt = block.timestamp;
        rec.nonce += 1; // burn the signature — replay reverts
        emit Rotated(msg.sender, oldWallet, newWallet);
    }

    // ── Recovery (lost-key path: 72h public delay, vetoable) ────────────────

    /// @notice The payee identity (the account that registered) opens a recovery when its payout
    ///         wallet is lost. The new wallet only takes effect after RECOVERY_DELAY, and only if the
    ///         current payout wallet does not veto. A pending recovery can't be replaced or restarted,
    ///         so nobody can keep resetting the timer (F-1).
    function requestRecovery(address payee, address newWallet) external {
        if (newWallet == address(0)) revert ZeroAddress();
        if (!_payees[payee].registered) revert NotRegistered();
        if (msg.sender != payee) revert NotPayee();
        if (_recoveries[payee].pending) revert RecoveryPending();
        uint256 executableAt = block.timestamp + RECOVERY_DELAY;
        _recoveries[payee] = Recovery({newWallet: newWallet, executableAt: executableAt, pending: true});
        emit RecoveryRequested(payee, newWallet, executableAt);
    }

    /// @notice Cancel a pending recovery. Callable ONLY by the payee's
    ///         current payout wallet.
    function vetoRecovery(address payee) external {
        if (msg.sender != _payees[payee].payoutWallet) revert NotCurrentWallet();
        Recovery storage rec = _recoveries[payee];
        if (!rec.pending) revert NoPendingRecovery();
        delete _recoveries[payee];
        emit Vetoed(payee);
    }

    /// @notice After the 72h delay, set the payout wallet to the requested
    ///         one. Reverts if there is no pending recovery or it is too early.
    function finalizeRecovery(address payee) external {
        Recovery storage rec = _recoveries[payee];
        if (!rec.pending) revert NoPendingRecovery();
        if (block.timestamp < rec.executableAt) revert RecoveryTooEarly(rec.executableAt);

        PayeeRecord storage p = _payees[payee];
        address newWallet = rec.newWallet;
        delete _recoveries[payee];
        p.payoutWallet = newWallet;
        p.lastChangedAt = block.timestamp;
        p.nonce += 1; // invalidate any outstanding rotation signatures
        emit RecoveryFinalized(payee, newWallet);
    }

    // ── Views ───────────────────────────────────────────────────────────────

    function payoutWalletOf(address payee) external view returns (address) {
        return _payees[payee].payoutWallet;
    }

    function isRegistered(address payee) external view returns (bool) {
        return _payees[payee].registered;
    }

    function walletLastChangedAt(address payee) external view returns (uint256) {
        return _payees[payee].lastChangedAt;
    }

    function rotationNonce(address payee) external view returns (uint256) {
        return _payees[payee].nonce;
    }

    function pendingRecovery(address payee)
        external
        view
        returns (address newWallet, uint256 executableAt, bool pending)
    {
        Recovery storage rec = _recoveries[payee];
        return (rec.newWallet, rec.executableAt, rec.pending);
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparator;
    }

    /// @notice The exact EIP-712 digest the current payout wallet must sign
    ///         to rotate `payee` to `newWallet` at the current nonce.
    function rotationDigest(address payee, address newWallet) public view returns (bytes32) {
        return rotationDigest(payee, newWallet, _payees[payee].nonce);
    }

    function rotationDigest(address payee, address newWallet, uint256 nonce) public view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(_ROTATE_TYPEHASH, payee, newWallet, nonce));
        return keccak256(abi.encodePacked("\x19\x01", _domainSeparator, structHash));
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /// @dev EOA: canonical ECDSA by `signer`. Contract: ERC-1271 `isValidSignature` must return the magic value.
    ///      The contract check is a staticcall, so the wallet can't change state or re-enter. A contract that
    ///      doesn't implement ERC-1271 (or reverts) simply fails the check.
    function _isValidSignature(address signer, bytes32 digest, bytes calldata signature) internal view returns (bool) {
        if (signer.code.length == 0) return _recover(digest, signature) == signer;
        (bool ok, bytes memory ret) =
            signer.staticcall(abi.encodeWithSelector(_ERC1271_MAGIC, digest, signature));
        return ok && ret.length >= 32 && bytes4(abi.decode(ret, (bytes32))) == _ERC1271_MAGIC;
    }

    function _recover(bytes32 digest, bytes calldata signature) internal pure returns (address) {
        if (signature.length != 65) revert InvalidSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        // Only canonical signatures: low-s and v of 27 or 28 (EIP-2 / OpenZeppelin ECDSA semantics).
        if (uint256(s) > _HALF_ORDER || (v != 27 && v != 28)) revert InvalidSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert InvalidSignature();
        return signer;
    }
}
