import type { Snapshot } from '../domain/types';

/** Off-chain app data (invoices, names). The chain holds money and wallets; this holds everything else. */
export interface Repository {
  load(): Promise<Snapshot>;
  save(s: Snapshot): Promise<void>;
  /** Fires when another tab (or process) changes the stored data. */
  subscribe(cb: (s: Snapshot) => void): () => void;
  clear(): Promise<void>;
}

export const emptySnapshot = (): Snapshot => ({ version: 2, owner: null, businessName: null, agentAddress: null, invoices: [] });
