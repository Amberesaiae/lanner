import type { Address, Snapshot } from '../domain/types';

/** Off-chain app data (invoices, names). The chain holds money and wallets; this holds everything else. */
export interface Repository {
  load(): Promise<Snapshot>;
  save(s: Snapshot): Promise<void>;
  /** Fires when another tab (or process) changes the stored data. */
  subscribe(cb: (s: Snapshot) => void): () => void;
  clear(): Promise<void>;
  /** Owner-scoped stores: switch to this wallet's own data and load it (empty for a fresh wallet). */
  useOwner?(owner: Address): Promise<Snapshot>;
  /** Owner-scoped stores: forget the active wallet without deleting its data. */
  forgetOwner?(): void;
  /** Remote stores only: make sure the server session belongs to this owner (asks the wallet to sign once). */
  signIn?(owner: Address, signMessage: (message: string) => Promise<`0x${string}`>): Promise<void>;
}

export const emptySnapshot = (): Snapshot => ({ version: 2, owner: null, businessName: null, agentAddress: null, invoices: [] });
