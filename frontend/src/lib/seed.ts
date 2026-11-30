import type { Address, AppState, Invoice, Payee } from './types';
import { fakeHash } from './format';

/** Demo wallets. `northlineLook` shares its first and last 4 hex chars with `northline`. */
export const ADDR = {
  business: '0x5ff5180bc0BdbcC0e15D637ebAbA8e3Cb91d26aA',
  agent: '0xDb4a8B29Fa952E49f512DBc17Db8eEd41E1fa64C',
  northline: '0xD8bEA0e7E153bf7cB3C706d85c524DDe44006655',
  northlineLook: '0xD8bE9a6BFE656c90bd5482a9DC0DFa29b9fa6655',
  ama: '0x4Ed35db41d94eD5Aefaf89fc43cB5Efa52f8ABAb',
  kwame: '0x2bCF19bBF8f89aE5C0fB8aF8e9AEFbb8Ebdb5eba',
  efua: '0xA4A56bf92Fd5DCAFd9DBE8065CeDE57F5E1f7514',
  stella: '0x3a5f6B1debcFD2C67b0bc8d3Bb1BD939BAaC9b4d',
  northlineOld: '0xdCEBbe45DcCf64D2bF0c3aCDB4aECcdd7f9fcc5D'
} as const satisfies Record<string, `0x${string}`>;

const ago = (now: number, minutes: number) => new Date(now - minutes * 60000).toISOString();
const ahead = (now: number, days: number) => new Date(now + days * 86400000).toISOString();
/** Minutes ago, but never earlier than today's midnight (so "paid today" stays today). */
const today = (now: number, minutes: number) => {
  const d = new Date(now);
  const sinceMidnight = Math.floor((now - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 60000);
  return Math.max(1, Math.min(minutes, sinceMidnight - 1));
};

const payee = (id: string, name: string, wallet: Address | null, paidBefore: boolean, signedMinutesAgo = 60 * 24 * 40): Payee => ({
  id,
  name,
  signedWallet: wallet,
  signedAt: wallet ? new Date(Date.now() - signedMinutesAgo * 60000).toISOString() : undefined,
  paidBefore,
});

export function createSeed(now = Date.now()): AppState {
  const payees: Payee[] = [
    payee('northline', 'Northline Logistics', ADDR.northline, true),
    payee('efua', 'Efua Design Lab', null, false),
    payee('ama', 'Ama Mensah Studio', ADDR.ama, true),
    payee('kwame', 'Kwame Prints', ADDR.kwame, true),
    payee('stella', 'Stella Okoro', ADDR.stella, true),
  ];

  const paid = (id: string, payeeId: string, memo: string, amount: number, minutesAgo: number, wallet: Address): Invoice => ({
    id,
    payeeId,
    memo,
    amount,
    dueAt: ago(now, minutesAgo),
    status: 'paid',
    requestedWallet: wallet,
    paidAt: ago(now, minutesAgo),
    paidBy: 'agent',
    txHash: fakeHash(`seed:${id}`),
    invoiceHash: fakeHash(`inv:${id}`),
  });

  const invoices: Invoice[] = [
    {
      id: 'INV-1042',
      payeeId: 'northline',
      memo: 'Freight, Nov',
      amount: 1860,
      dueAt: ahead(now, 3),
      status: 'held',
      reason: 'wallet-changed',
      requestedWallet: ADDR.northlineLook,
      invoiceHash: fakeHash('inv:INV-1042'),
    },
    {
      id: 'INV-1043',
      payeeId: 'efua',
      memo: 'Brand refresh',
      amount: 780,
      dueAt: ahead(now, 5),
      status: 'awaiting-signature',
      requestedWallet: ADDR.efua,
      invoiceHash: fakeHash('inv:INV-1043'),
    },
    paid('INV-1040', 'kwame', 'Print run, Nov', 320, today(now, 60), ADDR.kwame),
    paid('INV-1039', 'ama', 'Illustration set', 450, today(now, 2), ADDR.ama),
    paid('INV-1038', 'kwame', 'Packaging', 470, today(now, 180), ADDR.kwame),
    paid('INV-1037', 'stella', 'Copy edit', 260, 60 * 26, ADDR.stella),
    paid('INV-1036', 'ama', 'Brand sheet', 540, 60 * 50, ADDR.ama),
    paid('INV-1035', 'northline', 'Freight, Oct', 1620, 60 * 24 * 5, ADDR.northline),
  ];

  return {
    business: { name: 'Kofi & Co.', wallet: null },
    onboarded: false,
    agent: { agentId: null, wallet: null, paused: false, revoked: false, limits: null },
    payees,
    invoices,
    balance: 12480,
  };
}

/** A fully set-up business, for jumping straight to the app. */
export function createOnboardedSeed(now = Date.now()): AppState {
  const s = createSeed(now);
  return {
    ...s,
    onboarded: true,
    business: { name: 'Kofi & Co.', wallet: ADDR.business },
    agent: {
      agentId: 17,
      wallet: ADDR.agent,
      paused: false,
      revoked: false,
      limits: { perInvoice: 500, perDay: 2000, expiry: ahead(now, 30) },
    },
  };
}
