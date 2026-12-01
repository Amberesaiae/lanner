// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {SpritePayRouter} from "../src/SpritePayRouter.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {MockERC20} from "../src/MockERC20.sol";
import {OddERC20} from "./mocks/OddERC20.sol";
import {MockSmartWallet} from "./mocks/MockSmartWallet.sol";
import {MockSmartWalletFactory} from "./mocks/MockSmartWalletFactory.sol";

contract SpritePayTest is Test {
    // Redeclared for expectEmit matching.
    event Paid(bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy);
    event Rotated(address indexed payee, address oldWallet, address newWallet);

    uint256 internal constant OWNER_PK = 201;
    uint256 internal constant AGENT_PK = 202;
    uint256 internal constant DESIGNER_PK = 301; // payee identity key
    uint256 internal constant WALLET1_PK = 101; // designer's first payout wallet
    uint256 internal constant WALLET2_PK = 102; // rotated-to wallet
    uint256 internal constant RECOVERED_PK = 103; // recovery target wallet
    uint256 internal constant ATTACKER_PK = 666;

    uint256 internal constant PER_INVOICE = 500e6;
    uint256 internal constant PER_DAY = 1_000e6;

    MockERC20 internal token;
    PayeeRegistry internal registry;
    SpritePayRouter internal router;
    IdentityRegistry internal identities;

    address internal owner;
    address internal agent;
    address internal designer;
    address internal wallet1;
    address internal wallet2;
    address internal recoveredWallet;
    address internal attacker;
    address internal attackerWallet;

    bytes32 internal constant INV_1 = bytes32("INV-1042");
    bytes32 internal constant INV_2 = bytes32("INV-1043");
    bytes32 internal constant INV_3 = bytes32("INV-1044");

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        agent = vm.addr(AGENT_PK);
        designer = vm.addr(DESIGNER_PK);
        wallet1 = vm.addr(WALLET1_PK);
        wallet2 = vm.addr(WALLET2_PK);
        recoveredWallet = vm.addr(RECOVERED_PK);
        attacker = vm.addr(ATTACKER_PK);
        attackerWallet = attacker; // attacker wants funds at their own address

        token = new MockERC20();
        registry = new PayeeRegistry();
        router = new SpritePayRouter(address(token), address(registry));
        identities = new IdentityRegistry();

        token.mint(owner, 100_000e6);

        // Designer registers with wallet1 as payout wallet.
        vm.prank(designer);
        registry.register(wallet1);

        // Owner sets the agent's spending intent and approves the router.
        vm.startPrank(owner);
        router.setIntent(agent, PER_INVOICE, PER_DAY, block.timestamp + 7 days);
        router.approvePayee(designer); // the agent may only pay approved payees (F-2)
        token.approve(address(router), type(uint256).max);
        vm.stopPrank();
    }

    function _signRotation(address payee, address newWallet, uint256 signerPk) internal view returns (bytes memory) {
        bytes32 digest = registry.rotationDigest(payee, newWallet);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        return abi.encodePacked(r, s, v);
    }

    // ── Registry basics ─────────────────────────────────────────────────────

    function testRegister_views() public view {
        assertTrue(registry.isRegistered(designer));
        assertEq(registry.payoutWalletOf(designer), wallet1);
        assertEq(registry.walletLastChangedAt(designer), block.timestamp);
        assertFalse(registry.isRegistered(attacker));
    }

    function testRegister_twiceReverts() public {
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.AlreadyRegistered.selector);
        registry.register(wallet1);
    }

    // ── Happy path payments ─────────────────────────────────────────────────

    function testPay_agentPays_fundsLandInRegisteredWallet() public {
        vm.expectEmit(true, true, false, true, address(router));
        emit Paid(INV_1, designer, wallet1, 400e6, agent);

        vm.prank(agent);
        router.pay(owner, INV_1, designer, 400e6);

        assertEq(token.balanceOf(wallet1), 400e6);
        assertEq(token.balanceOf(owner), 100_000e6 - 400e6);
        assertEq(token.balanceOf(address(router)), 0); // router never holds funds
        assertTrue(router.isPaid(owner, INV_1));
        assertEq(router.spentToday(owner), 400e6);
    }

    function testPay_ownerPaysThemself() public {
        vm.prank(owner);
        router.pay(owner, INV_1, designer, 250e6);
        assertEq(token.balanceOf(wallet1), 250e6);
    }

    function testPay_strangerReverts() public {
        vm.prank(attacker);
        vm.expectRevert(SpritePayRouter.NotAuthorized.selector);
        router.pay(owner, INV_1, designer, 100e6);
    }

    // ── Rotation ────────────────────────────────────────────────────────────

    function testRotate_thenPaymentLandsInNewWallet() public {
        bytes memory sig = _signRotation(designer, wallet2, WALLET1_PK);

        vm.expectEmit(true, false, false, true, address(registry));
        emit Rotated(designer, wallet1, wallet2);

        vm.prank(designer);
        registry.rotate(wallet2, sig);

        assertEq(registry.payoutWalletOf(designer), wallet2);

        vm.prank(agent);
        router.pay(owner, INV_1, designer, 400e6);
        assertEq(token.balanceOf(wallet2), 400e6);
        assertEq(token.balanceOf(wallet1), 0);
    }

    // ── Recovery ────────────────────────────────────────────────────────────

    function testRecovery_finalizedAfter72h_walletUpdated() public {
        vm.prank(designer); // only the payee identity may open a recovery (F-1)
        registry.requestRecovery(designer, recoveredWallet);

        vm.warp(block.timestamp + 72 hours);
        registry.finalizeRecovery(designer);

        assertEq(registry.payoutWalletOf(designer), recoveredWallet);

        vm.prank(agent);
        router.pay(owner, INV_1, designer, 400e6);
        assertEq(token.balanceOf(recoveredWallet), 400e6);
    }

    function testRecovery_finalizeBefore72hReverts() public {
        vm.prank(designer);
        registry.requestRecovery(designer, recoveredWallet);
        vm.warp(block.timestamp + 71 hours);
        vm.expectRevert(
            abi.encodeWithSelector(PayeeRegistry.RecoveryTooEarly.selector, block.timestamp + 1 hours)
        );
        registry.finalizeRecovery(designer);
        assertEq(registry.payoutWalletOf(designer), wallet1);
    }

    // ── ATTACK TESTS ────────────────────────────────────────────────────────

    /// A1 — The agent is fooled by a "we changed our bank details" email and
    /// pays exactly as instructed. The money still lands in the payee's
    /// REGISTERED wallet; every route that could divert it to the attacker
    /// reverts. The attacker's balance stays zero.
    function testAttack_fooledAgentCannotRedirect() public {
        // Fooled agent pays the designer's invoice — funds follow the registry.
        vm.prank(agent);
        router.pay(owner, INV_1, designer, 400e6);
        assertEq(token.balanceOf(wallet1), 400e6);
        assertEq(token.balanceOf(attackerWallet), 0);

        // Agent tries to pay the attacker directly as "payee" — unregistered.
        vm.prank(agent);
        vm.expectRevert(SpritePayRouter.PayeeNotRegistered.selector);
        router.pay(owner, INV_2, attacker, 400e6);

        // Attacker tries to pay themself out of the owner's allowance.
        vm.prank(attacker);
        vm.expectRevert(SpritePayRouter.NotAuthorized.selector);
        router.pay(owner, INV_2, designer, 400e6);

        // Attacker tries to rotate the designer's wallet — rotate is scoped
        // to msg.sender's own record, and the attacker has none.
        bytes memory attackerSig = _signRotation(attacker, attackerWallet, ATTACKER_PK);
        vm.prank(attacker);
        vm.expectRevert(PayeeRegistry.NotRegistered.selector);
        registry.rotate(attackerWallet, attackerSig);

        assertEq(token.balanceOf(attackerWallet), 0);
    }

    /// A2 — The owner themself is fooled and tries to pay the attacker.
    /// There is no function that pays an arbitrary address: pay() takes a
    /// payee, and an unregistered payee reverts.
    function testAttack_ownerCannotPayAttackerDirectly() public {
        vm.prank(owner);
        vm.expectRevert(SpritePayRouter.PayeeNotRegistered.selector);
        router.pay(owner, INV_1, attacker, 400e6);
        assertEq(token.balanceOf(attackerWallet), 0);
        assertEq(token.balanceOf(owner), 100_000e6);
    }

    /// A3 — Rotation signed by anyone other than the CURRENT payout wallet
    /// reverts: the attacker's key, and even the payee identity's own key
    /// (custody lives with the payout wallet). A replayed signature reverts
    /// because the nonce moved.
    function testAttack_rotationWithoutCurrentWalletSignatureReverts() public {
        // Precompute signatures first: _signRotation makes an external call
        // (rotationDigest), which would otherwise consume vm.expectRevert.
        bytes memory attackerSig = _signRotation(designer, attackerWallet, ATTACKER_PK);
        bytes memory identitySig = _signRotation(designer, wallet2, DESIGNER_PK);
        bytes memory goodSig = _signRotation(designer, wallet2, WALLET1_PK);

        // Signed by the attacker.
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(attackerWallet, attackerSig);

        // Signed by the payee identity — still not the current payout wallet.
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, identitySig);

        // Legit rotation by the current wallet succeeds…
        vm.prank(designer);
        registry.rotate(wallet2, goodSig);
        assertEq(registry.payoutWalletOf(designer), wallet2);

        // …and replaying that same signature now reverts (nonce burned, and
        // the current wallet has changed).
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, goodSig);
    }

    /// A4 — Attacker opens a recovery pointing at their own wallet. The real
    /// payee vetoes from the current wallet; after 72h the finalize reverts
    /// and the wallet is unchanged.
    function testAttack_recoveryVetoedByRealPayee() public {
        // A stranger can no longer open a recovery for someone else (F-1)…
        vm.prank(attacker);
        vm.expectRevert(PayeeRegistry.NotPayee.selector);
        registry.requestRecovery(designer, attackerWallet);
        // …so the case left is a stolen payee identity key requesting a wallet the attacker controls.
        vm.prank(designer);
        registry.requestRecovery(designer, attackerWallet);

        // Attacker cannot veto their own attack away from scrutiny — only
        // the current payout wallet can veto.
        vm.prank(attacker);
        vm.expectRevert(PayeeRegistry.NotCurrentWallet.selector);
        registry.vetoRecovery(designer);

        // The real payee vetoes from the current payout wallet.
        vm.prank(wallet1);
        registry.vetoRecovery(designer);

        vm.warp(block.timestamp + 73 hours);
        vm.expectRevert(PayeeRegistry.NoPendingRecovery.selector);
        registry.finalizeRecovery(designer);

        assertEq(registry.payoutWalletOf(designer), wallet1);
        assertEq(token.balanceOf(attackerWallet), 0);
    }

    /// A5 (F-1) — Nobody can keep restarting a pending recovery to block it or reset its timer.
    function testAttack_pendingRecoveryCannotBeReplacedOrRestarted() public {
        vm.prank(designer);
        registry.requestRecovery(designer, recoveredWallet);
        (, uint256 executableAt,) = registry.pendingRecovery(designer);

        vm.warp(block.timestamp + 71 hours);
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.RecoveryPending.selector);
        registry.requestRecovery(designer, attackerWallet);
        vm.prank(attacker);
        vm.expectRevert(PayeeRegistry.NotPayee.selector);
        registry.requestRecovery(designer, attackerWallet);

        (address pendingWallet, uint256 stillAt,) = registry.pendingRecovery(designer);
        assertEq(pendingWallet, recoveredWallet);
        assertEq(stillAt, executableAt);
        vm.warp(executableAt);
        registry.finalizeRecovery(designer);
        assertEq(registry.payoutWalletOf(designer), recoveredWallet);
    }

    /// A6 (F-2) — A stolen agent key can't pay a payee the owner never approved, even a registered one.
    function testAttack_agentCannotPayUnapprovedPayee() public {
        vm.prank(attacker);
        registry.register(attackerWallet);

        vm.prank(agent);
        vm.expectRevert(SpritePayRouter.PayeeNotApproved.selector);
        router.pay(owner, INV_1, attacker, 100e6);
        assertEq(token.balanceOf(attackerWallet), 0);

        // The owner paying a payee themself is the approval; after that the agent may pay them.
        vm.prank(owner);
        router.pay(owner, INV_1, attacker, 1e6);
        assertTrue(router.isApprovedPayee(owner, attacker));
        vm.prank(agent);
        router.pay(owner, INV_2, attacker, 1e6);

        // And the owner can take the approval back.
        vm.prank(owner);
        router.revokePayee(attacker);
        vm.prank(agent);
        vm.expectRevert(SpritePayRouter.PayeeNotApproved.selector);
        router.pay(owner, bytes32("INV-3"), attacker, 1e6);
    }

    /// F-3 — A USDT-style token (transferFrom returns nothing) pays; one that returns false fails and moves nothing.
    function testToken_noReturnValuePays_falseReturnReverts() public {
        OddERC20 noRet = new OddERC20(OddERC20.Mode.NoReturn);
        SpritePayRouter r1 = new SpritePayRouter(address(noRet), address(registry));
        noRet.mint(owner, 1_000e6);
        vm.startPrank(owner);
        noRet.approve(address(r1), type(uint256).max);
        r1.setIntent(agent, PER_INVOICE, PER_DAY, block.timestamp + 1 days);
        r1.pay(owner, INV_1, designer, 100e6);
        vm.stopPrank();
        assertEq(noRet.balanceOf(wallet1), 100e6);

        OddERC20 falsy = new OddERC20(OddERC20.Mode.ReturnsFalse);
        SpritePayRouter r2 = new SpritePayRouter(address(falsy), address(registry));
        falsy.mint(owner, 1_000e6);
        vm.startPrank(owner);
        falsy.approve(address(r2), type(uint256).max);
        r2.setIntent(agent, PER_INVOICE, PER_DAY, block.timestamp + 1 days);
        vm.expectRevert(SpritePayRouter.TransferFailed.selector);
        r2.pay(owner, INV_1, designer, 100e6);
        vm.stopPrank();
        assertFalse(r2.isPaid(owner, INV_1));
    }

    /// F-4 — The malleable twin of a valid rotation signature (high s) and a bad v are rejected.
    function testRotate_rejectsHighSAndBadV() public {
        bytes memory sig = _signRotation(designer, wallet2, WALLET1_PK);
        (bytes32 r, bytes32 s, uint8 v) = _split(sig);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory highS = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        bytes memory badV = abi.encodePacked(r, s, uint8(v + 2));

        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, highS);
        vm.prank(designer);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, badV);

        vm.prank(designer);
        registry.rotate(wallet2, sig);
        assertEq(registry.payoutWalletOf(designer), wallet2);
    }

    /// ERC-1271 — A smart-contract payout wallet approves its own rotation; others can't, and a refusal holds.
    function testRotate_smartWalletPayout_erc1271() public {
        address keyHolder = vm.addr(WALLET1_PK);
        MockSmartWallet smart = new MockSmartWallet(keyHolder);
        address payee2 = address(0xBEEF);
        vm.prank(payee2);
        registry.register(address(smart));

        bytes32 digest = registry.rotationDigest(payee2, wallet2);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER_PK, digest);
        vm.prank(payee2);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, abi.encodePacked(r, s, v));

        vm.prank(keyHolder);
        smart.setRefuse(true);
        (v, r, s) = vm.sign(WALLET1_PK, digest);
        vm.prank(payee2);
        vm.expectRevert(PayeeRegistry.InvalidSignature.selector);
        registry.rotate(wallet2, abi.encodePacked(r, s, v));

        vm.prank(keyHolder);
        smart.setRefuse(false);
        vm.prank(payee2);
        registry.rotate(wallet2, abi.encodePacked(r, s, v));
        assertEq(registry.payoutWalletOf(payee2), wallet2);
    }

    /// ERC-6492 — An undeployed smart wallet approves a rotation: the signature deploys it, then ERC-1271 decides.
    function testRotate_undeployedSmartWallet_erc6492() public {
        MockSmartWalletFactory factory = new MockSmartWalletFactory();
        address keyHolder = vm.addr(WALLET1_PK);
        bytes32 salt = bytes32(uint256(7));
        address predicted = factory.predict(keyHolder, salt);
        address payee2 = address(0xCAFE);
        vm.prank(payee2);
        registry.register(predicted);
        assertEq(predicted.code.length, 0);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WALLET1_PK, registry.rotationDigest(payee2, wallet2));
        bytes memory wrapped = abi.encodePacked(
            abi.encode(address(factory), abi.encodeCall(MockSmartWalletFactory.deploy, (keyHolder, salt)), abi.encodePacked(r, s, v)),
            bytes32(0x6492649264926492649264926492649264926492649264926492649264926492)
        );
        vm.prank(payee2);
        registry.rotate(wallet2, wrapped);
        assertGt(predicted.code.length, 0);
        assertEq(registry.payoutWalletOf(payee2), wallet2);
    }

    function _split(bytes memory sig) internal pure returns (bytes32 r, bytes32 s, uint8 v) {
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }

    // ── Caps, expiry, double-pay, pause ─────────────────────────────────────

    function testCap_perInvoiceReverts() public {
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(SpritePayRouter.ExceedsPerInvoiceCap.selector, PER_INVOICE + 1, PER_INVOICE)
        );
        router.pay(owner, INV_1, designer, PER_INVOICE + 1);
    }

    function testCap_dailyCapExhaustionReverts_thenResetsNextDay() public {
        vm.startPrank(agent);
        router.pay(owner, INV_1, designer, 400e6);
        router.pay(owner, INV_2, designer, 400e6);
        vm.expectRevert(abi.encodeWithSelector(SpritePayRouter.ExceedsDailyCap.selector, 400e6, 200e6));
        router.pay(owner, INV_3, designer, 400e6);
        vm.stopPrank();

        // Next day the allowance resets (intent still within its 7-day expiry).
        vm.warp(block.timestamp + 1 days);
        vm.prank(agent);
        router.pay(owner, INV_3, designer, 400e6);
        assertEq(token.balanceOf(wallet1), 1_200e6);
    }

    function testExpiry_reverts() public {
        vm.warp(block.timestamp + 7 days + 1);
        vm.prank(agent);
        vm.expectRevert(SpritePayRouter.IntentExpired.selector);
        router.pay(owner, INV_1, designer, 100e6);
    }

    function testDoublePay_sameInvoiceReverts() public {
        vm.startPrank(agent);
        router.pay(owner, INV_1, designer, 400e6);
        vm.expectRevert(SpritePayRouter.InvoiceAlreadyPaid.selector);
        router.pay(owner, INV_1, designer, 400e6);
        vm.stopPrank();
    }

    function testPaused_reverts_thenUnpauseWorks() public {
        vm.prank(owner);
        router.pause();

        vm.prank(agent);
        vm.expectRevert(SpritePayRouter.OwnerPaused.selector);
        router.pay(owner, INV_1, designer, 100e6);

        vm.prank(owner);
        router.unpause();

        vm.prank(agent);
        router.pay(owner, INV_1, designer, 100e6);
        assertEq(token.balanceOf(wallet1), 100e6);
    }

    function testNoIntent_reverts() public {
        address stranger = vm.addr(999);
        vm.prank(stranger);
        vm.expectRevert(SpritePayRouter.IntentNotFound.selector);
        router.pay(stranger, INV_1, designer, 100e6);
    }

    // ── IdentityRegistry ────────────────────────────────────────────────────

    function testIdentityRegistry_registerAndViews() public {
        assertFalse(identities.isRegisteredAgent(agent));

        vm.prank(agent);
        uint256 id = identities.register("ipfs://spritepay-agent-1");

        assertEq(id, 1);
        assertEq(identities.ownerOf(id), agent);
        assertEq(identities.agentWallet(id), agent);
        assertEq(identities.metadataURI(id), "ipfs://spritepay-agent-1");
        assertTrue(identities.isRegisteredAgent(agent));
        assertFalse(identities.isRegisteredAgent(attacker));

        vm.prank(owner);
        uint256 id2 = identities.register("ipfs://spritepay-agent-2");
        assertEq(id2, 2);
    }
}
