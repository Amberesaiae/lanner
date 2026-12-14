import type { Address, Hex, Intent, Network, PayeeChain, PaymentReceipt, TokenInfo, TxResult, WalletEvent } from '../domain/types';

/** What a payment would do if sent now, from a dry run against the chain. Nothing is sent. */
export type PayCheck =
  | { ok: true; wallet: Address; amount: bigint }
  | { ok: false; error: Error };

export interface ConnectOptions {
  /** The account that must be connected (e.g. the payee identity on an invoice). */
  as?: Address;
  /** Demo only: which simulated person to connect as when `as` is not given. */
  persona?: string;
}

/**
 * Everything the app needs from the chain, and nothing else. Two adapters implement it:
 * `DemoChain` (a simulated ledger that follows the contracts' rules) and `ViemChain`
 * (the deployed contracts through a wallet). One conformance suite runs against both.
 *
 * Writes act as the connected account. Methods revert with `ChainRevert`.
 */
export interface ChainPort {
  readonly kind: 'demo' | 'viem';
  readonly network: Network;
  readonly token: TokenInfo;
  readonly capabilities: { timeTravel: boolean };

  /* session */
  account(): Address | null;
  connect(opts?: ConnectOptions): Promise<Address>;
  disconnect(): void;
  /** Silently re-attach an already-authorised wallet (no prompt), if the adapter supports it. */
  restore?(): Promise<void>;
  onAccountChange(cb: (a: Address | null) => void): () => void;
  /** Fires after any state change this adapter can see. */
  onChange(cb: () => void): () => void;
  /** Chain time in ms. */
  now(): Promise<number>;

  /* reads */
  balanceOf(owner: Address): Promise<bigint>;
  /** Gas balance (tQDAY on Aevum). */
  nativeBalanceOf(a: Address): Promise<bigint>;
  allowanceOf(owner: Address): Promise<bigint>;
  intentOf(owner: Address): Promise<Intent | null>;
  isPaused(owner: Address): Promise<boolean>;
  spentToday(owner: Address): Promise<bigint>;
  isPaid(owner: Address, ref: Hex): Promise<boolean>;
  /** The owner approved this payee: the agent may pay them (the owner paying them once approves them). */
  isApprovedPayee(owner: Address, payee: Address): Promise<boolean>;
  payee(identity: Address): Promise<PayeeChain>;
  walletHistory(identity: Address): Promise<WalletEvent[]>;
  agentIdOf(wallet: Address): Promise<bigint | null>;
  recoveryDelayMs(): Promise<number>;
  /** A payment, from its transaction. Works without any login. */
  receipt(txHash: Hex): Promise<PaymentReceipt | null>;
  /** The payment for an invoice, if one was made (optionally by a specific owner). */
  findPayment(ref: Hex, owner?: Address): Promise<PaymentReceipt | null>;

  /* owner */
  approve(amount: bigint): Promise<TxResult>;
  setIntent(intent: Intent): Promise<TxResult>;
  clearIntent(): Promise<TxResult>;
  pause(): Promise<TxResult>;
  approvePayee(payee: Address): Promise<TxResult>;
  revokePayee(payee: Address): Promise<TxResult>;
  unpause(): Promise<TxResult>;
  /** Owner or the intent's agent (approved payees only). There is no destination: the registry decides. */
  pay(args: { owner: Address; ref: Hex; payee: Address; amount: bigint }): Promise<TxResult>;

  /** Dry-run `pay` as the connected account: the exact wallet the money would reach, or the revert. */
  simulatePay(args: { owner: Address; ref: Hex; payee: Address; amount: bigint }): Promise<PayCheck>;
  /** Send gas money (e.g. owner tops up the agent's wallet). */
  sendNative(to: Address, amount: bigint): Promise<TxResult>;

  /* payee */
  registerPayee(payoutWallet: Address): Promise<TxResult>;
  /** Rotation is signed by the CURRENT payout wallet. `signer` defaults to the connected account. */
  rotateWallet(newWallet: Address, signer?: Address): Promise<TxResult>;
  /** Only the payee identity, and not while one is pending. */
  requestRecovery(payee: Address, newWallet: Address): Promise<TxResult>;
  vetoRecovery(payee: Address): Promise<TxResult>;
  finalizeRecovery(payee: Address): Promise<TxResult>;

  /** Sign a plain message as the connected account (Sign-In with Ethereum). */
  signMessage(message: string): Promise<`0x${string}`>;

  /* agent identity (ERC-8004-style). Registered by the agent's own wallet. */
  registerAgent(metadataURI: string): Promise<TxResult & { agentId: bigint }>;

  /** Test/demo helper: move chain time forward. Only when capabilities.timeTravel. */
  advanceTime(ms: number): Promise<void>;
}
