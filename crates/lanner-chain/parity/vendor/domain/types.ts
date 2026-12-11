export type Hex = `0x${string}`;
export type Address = `0x${string}`;

export interface TokenInfo {
  address: Address;
  symbol: string;
  decimals: number;
}

export interface Network {
  chainId: number;
  name: string;
  rpcUrl?: string;
  /** Base URL of a block explorer. Absent means "link to the in-app receipt instead". */
  explorerUrl?: string;
  nativeSymbol: string;
}

/** What the owner signs for their agent (SpritePayRouter.setIntent). Times are ms. */
export interface Intent {
  agent: Address;
  maxPerInvoice: bigint;
  maxPerDay: bigint;
  expiry: number;
}

export interface RecoveryRequest {
  newWallet: Address;
  executableAt: number;
}

/** PayeeRegistry state for one payee identity. Times are ms. */
export interface PayeeChain {
  registered: boolean;
  payoutWallet: Address | null;
  lastChangedAt: number | null;
  nonce: bigint;
  recovery: RecoveryRequest | null;
}

export type WalletEventKind = 'registered' | 'rotated' | 'recovered';
export interface WalletEvent {
  kind: WalletEventKind;
  wallet: Address;
  previous: Address | null;
  at: number;
  txHash: Hex;
}

export interface TxResult {
  hash: Hex;
  /** chain time of inclusion, ms */
  at: number;
}

/** A payment, read back from the chain. This is what a public receipt shows. */
export interface PaymentReceipt {
  txHash: Hex;
  invoiceRef: Hex;
  payee: Address;
  /** The wallet that actually received the money (registry value at execution). */
  wallet: Address;
  amount: bigint;
  paidBy: Address;
  /** Token source of funds (owner). Null if the transfer log is missing. */
  owner: Address | null;
  at: number;
}

/* ───────── off-chain (app data) ───────── */

export type InvoiceStatus = 'awaiting-payee' | 'ready' | 'held' | 'paid' | 'rejected';

export type HoldReason =
  | 'unregistered'
  | 'wallet-mismatch'
  | 'recent-change'
  | 'recovery-pending'
  | 'new-payee'
  | 'over-limit'
  | 'daily-cap'
  | 'funds'
  | 'agent-inactive';

export interface Hold {
  reason: HoldReason;
  at: number;
}

export interface Invoice {
  /** Human id, also the on-chain invoiceId (bytes32-encoded). */
  id: string;
  payee: Address | null;
  payeeName: string;
  memo: string;
  amount: bigint;
  dueAt: number;
  createdAt: number;
  /** Wallet written on the invoice itself. Null when the invoice names none. */
  claimedWallet: Address | null;
  status: InvoiceStatus;
  hold?: Hold;
  /** The owner asked the payee to confirm a different wallet. */
  confirmationRequested?: boolean;
  paid?: { txHash: Hex; at: number; by: 'agent' | 'owner'; wallet: Address };
}

export interface Snapshot {
  version: 2;
  owner: Address | null;
  businessName: string | null;
  agentAddress: Address | null;
  invoices: Invoice[];
}

/** A payee, derived from invoices: there is no separate payee table to drift. */
export interface PayeeSummary {
  address: Address;
  name: string;
  invoiceCount: number;
  paidBefore: boolean;
}
