export type Address = `0x${string}`;

/** Why the agent handed an invoice to a person (docs/flows.md F5). */
export type HoldReason = 'wallet-changed' | 'new-payee' | 'over-limit' | 'daily-cap';

export type InvoiceStatus =
  | 'awaiting-signature' // payee has not signed their wallet yet
  | 'held' // agent stopped; a person decides
  | 'resign-requested' // person asked the payee to sign again
  | 'paid'
  | 'rejected';

export interface Payee {
  id: string;
  name: string;
  /** The only wallet this payee ever signed. Null until they sign. */
  signedWallet: Address | null;
  signedAt?: string;
  /** Previous signed wallet, used to detect a change. */
  previousWallet?: Address;
  /** Payees the business has paid before. */
  paidBefore: boolean;
}

export interface Invoice {
  id: string;
  payeeId: string;
  memo: string;
  amount: number;
  dueAt: string;
  status: InvoiceStatus;
  /** Wallet requested on the invoice itself (may differ from the signed one). */
  requestedWallet: Address;
  reason?: HoldReason;
  paidAt?: string;
  paidBy?: 'agent' | 'person';
  approvedBy?: string;
  txHash?: string;
  invoiceHash: string;
}

export interface Limits {
  perInvoice: number;
  perDay: number;
  /** ISO date */
  expiry: string;
}

export interface Agent {
  agentId: number | null;
  wallet: Address | null;
  paused: boolean;
  revoked: boolean;
  limits: Limits | null;
}

export interface Business {
  name: string;
  wallet: Address | null;
}

export interface AppState {
  business: Business;
  onboarded: boolean;
  agent: Agent;
  payees: Payee[];
  invoices: Invoice[];
  balance: number;
}
