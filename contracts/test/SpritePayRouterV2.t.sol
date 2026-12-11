// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {SpritePayRouter} from "../src/SpritePayRouter.sol";
import {SpritePayRouterV2} from "../src/SpritePayRouterV2.sol";
import {MockERC20} from "../src/MockERC20.sol";

contract SpritePayRouterV2Test is Test {
    event Paid(bytes32 indexed invoiceId, address indexed payee, address wallet, uint256 amount, address paidBy);
    event PaidTo(
        bytes32 indexed invoiceId, address indexed payee, address indexed wallet, uint256 amount, address paidBy
    );

    uint256 internal constant PER_INVOICE = 500e6;
    uint256 internal constant PER_DAY = 1_000e6;
    uint256 internal constant WALLET1_PK = 101;
    uint256 internal constant WALLET2_PK = 102;

    MockERC20 internal token;
    PayeeRegistry internal registry;
    SpritePayRouterV2 internal router;
    SpritePayRouter internal v1;

    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address internal designer = makeAddr("designer");
    address internal stranger = makeAddr("stranger");
    address internal wallet1;
    address internal wallet2;
    address internal recovered = makeAddr("recovered");

    bytes32 internal constant INV_1 = bytes32("INV-1");
    bytes32 internal constant INV_2 = bytes32("INV-2");

    function setUp() public {
        wallet1 = vm.addr(WALLET1_PK);
        wallet2 = vm.addr(WALLET2_PK);
        token = new MockERC20();
        registry = new PayeeRegistry();
        router = new SpritePayRouterV2(address(token), address(registry));
        v1 = new SpritePayRouter(address(token), address(registry));
        token.mint(owner, 100_000e6);
        vm.prank(designer);
        registry.register(wallet1);
        vm.startPrank(owner);
        router.setIntent(agent, PER_INVOICE, PER_DAY, block.timestamp + 7 days);
        router.approvePayee(designer);
        token.approve(address(router), type(uint256).max);
        v1.setIntent(agent, PER_INVOICE, PER_DAY, block.timestamp + 7 days);
        v1.approvePayee(designer);
        token.approve(address(v1), type(uint256).max);
        vm.stopPrank();
    }

    function _rotateTo(address newWallet) internal {
        bytes32 digest = registry.rotationDigest(designer, newWallet);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(WALLET1_PK, digest);
        vm.prank(designer);
        registry.rotate(newWallet, abi.encodePacked(r, s, v));
    }

    // ── payTo ───────────────────────────────────────────────────────────────

    function test_payTo_happy_path() public {
        vm.expectEmit(true, true, false, true, address(router));
        emit Paid(INV_1, designer, wallet1, 100e6, agent);
        vm.expectEmit(true, true, true, true, address(router));
        emit PaidTo(INV_1, designer, wallet1, 100e6, agent);
        vm.prank(agent);
        router.payTo(owner, INV_1, designer, 100e6, wallet1);
        assertEq(token.balanceOf(wallet1), 100e6);
        assertEq(token.balanceOf(address(router)), 0);
        assertTrue(router.isPaid(owner, INV_1));
        assertEq(router.spentToday(owner), 100e6);
    }

    function test_payTo_rotation_between_quote_and_pay_reverts() public {
        address quoted = registry.payoutWalletOf(designer);
        _rotateTo(wallet2);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SpritePayRouterV2.WalletChanged.selector, quoted, wallet2));
        router.payTo(owner, INV_1, designer, 100e6, quoted);
        assertEq(token.balanceOf(wallet2), 0);
        assertFalse(router.isPaid(owner, INV_1));
        // Re-quoting succeeds.
        vm.prank(agent);
        router.payTo(owner, INV_1, designer, 100e6, wallet2);
        assertEq(token.balanceOf(wallet2), 100e6);
    }

    function test_payTo_recovery_between_quote_and_pay_reverts() public {
        address quoted = registry.payoutWalletOf(designer);
        vm.prank(designer);
        registry.requestRecovery(designer, recovered);
        vm.warp(block.timestamp + registry.RECOVERY_DELAY());
        registry.finalizeRecovery(designer);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SpritePayRouterV2.WalletChanged.selector, quoted, recovered));
        router.payTo(owner, INV_1, designer, 100e6, quoted);
        assertEq(token.balanceOf(recovered), 0);
    }

    function test_payTo_zero_expected_reverts() public {
        vm.prank(owner);
        vm.expectRevert(SpritePayRouterV2.ZeroAddress.selector);
        router.payTo(owner, INV_1, designer, 100e6, address(0));
    }

    function test_payTo_unregistered_reverts() public {
        vm.prank(owner);
        vm.expectRevert(SpritePayRouterV2.PayeeNotRegistered.selector);
        router.payTo(owner, INV_1, stranger, 100e6, wallet1);
    }

    function test_payTo_v1_guards_still_hold() public {
        // per-invoice cap
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(SpritePayRouterV2.ExceedsPerInvoiceCap.selector, 501e6, PER_INVOICE));
        router.payTo(owner, INV_1, designer, 501e6, wallet1);
        // zero amount
        vm.prank(agent);
        vm.expectRevert(SpritePayRouterV2.ZeroAmount.selector);
        router.payTo(owner, INV_1, designer, 0, wallet1);
        // not authorised
        vm.prank(stranger);
        vm.expectRevert(SpritePayRouterV2.NotAuthorized.selector);
        router.payTo(owner, INV_1, designer, 1e6, wallet1);
        // no intent
        vm.prank(stranger);
        vm.expectRevert(SpritePayRouterV2.IntentNotFound.selector);
        router.payTo(stranger, INV_1, designer, 1e6, wallet1);
        // daily cap
        vm.startPrank(agent);
        router.payTo(owner, INV_1, designer, 500e6, wallet1);
        router.payTo(owner, INV_2, designer, 400e6, wallet1);
        vm.expectRevert(abi.encodeWithSelector(SpritePayRouterV2.ExceedsDailyCap.selector, 200e6, 100e6));
        router.payTo(owner, bytes32("INV-3"), designer, 200e6, wallet1);
        // already paid
        vm.expectRevert(SpritePayRouterV2.InvoiceAlreadyPaid.selector);
        router.payTo(owner, INV_1, designer, 1e6, wallet1);
        // also guards pay()/payTo() share the paid set
        vm.expectRevert(SpritePayRouterV2.InvoiceAlreadyPaid.selector);
        router.pay(owner, INV_1, designer, 1e6);
        vm.stopPrank();
    }

    function test_payTo_pause_and_expiry_and_approval() public {
        vm.prank(owner);
        router.pause();
        vm.prank(agent);
        vm.expectRevert(SpritePayRouterV2.OwnerPaused.selector);
        router.payTo(owner, INV_1, designer, 1e6, wallet1);
        vm.prank(owner);
        router.unpause();

        vm.prank(owner);
        router.revokePayee(designer);
        vm.prank(agent);
        vm.expectRevert(SpritePayRouterV2.PayeeNotApproved.selector);
        router.payTo(owner, INV_1, designer, 1e6, wallet1);
        // the owner paying is the approval
        vm.prank(owner);
        router.payTo(owner, INV_1, designer, 1e6, wallet1);
        assertTrue(router.isApprovedPayee(owner, designer));

        vm.warp(block.timestamp + 8 days);
        vm.prank(agent);
        vm.expectRevert(SpritePayRouterV2.IntentExpired.selector);
        router.payTo(owner, INV_2, designer, 1e6, wallet1);
    }

    function test_pay_still_works_and_follows_rotation() public {
        _rotateTo(wallet2);
        vm.prank(agent);
        router.pay(owner, INV_1, designer, 100e6);
        assertEq(token.balanceOf(wallet2), 100e6);
    }

    // ── Gas comparison (warm state, same conditions) ────────────────────────

    function test_gas_comparison() public {
        vm.startPrank(agent);
        // Warm the daily slot on each router first so both measurements are like-for-like.
        v1.pay(owner, bytes32("W"), designer, 1e6);
        router.pay(owner, bytes32("W"), designer, 1e6);

        uint256 g = gasleft();
        v1.pay(owner, INV_1, designer, 10e6);
        uint256 gV1 = g - gasleft();
        g = gasleft();
        router.pay(owner, INV_1, designer, 10e6);
        uint256 gV2Pay = g - gasleft();
        g = gasleft();
        router.payTo(owner, INV_2, designer, 10e6, wallet1);
        uint256 gV2PayTo = g - gasleft();
        vm.stopPrank();
        console2.log("v1.pay       ", gV1);
        console2.log("v2.pay       ", gV2Pay);
        console2.log("v2.payTo     ", gV2PayTo);
        assertLt(gV2PayTo, gV1 + 5_000);
    }
}
