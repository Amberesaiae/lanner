import { short } from './format';

/** Every contract revert the app understands. Both chain adapters raise exactly these. */
export type RevertCode =
  | 'IntentNotFound' | 'IntentExpired' | 'NotAuthorized' | 'OwnerPaused' | 'PayeeNotRegistered'
  | 'ZeroAmount' | 'ExceedsPerInvoiceCap' | 'ExceedsDailyCap' | 'InvoiceAlreadyPaid' | 'TransferFailed'
  | 'ZeroAddress' | 'AlreadyRegistered' | 'NotRegistered' | 'InvalidSignature' | 'NoPendingRecovery'
  | 'RecoveryTooEarly' | 'NotCurrentWallet' | 'AgentNotFound' | 'PayeeNotApproved' | 'NotPayee' | 'RecoveryPending'
  | 'InsufficientAllowance' | 'InsufficientBalance';

export class ChainRevert extends Error {
  constructor(public readonly code: RevertCode, public readonly args: Record<string, unknown> = {}) {
    super(code);
    this.name = 'ChainRevert';
  }
}

export class UserRejected extends Error { constructor() { super('Request rejected in wallet'); this.name = 'UserRejected'; } }
export class NoWallet extends Error { constructor() { super('No wallet found'); this.name = 'NoWallet'; } }
export class WrongNetwork extends Error { constructor(public readonly expected: string) { super(`Wrong network, expected ${expected}`); this.name = 'WrongNetwork'; } }
export class WrongAccount extends Error { constructor(public readonly expected: string) { super(`Connect ${expected}`); this.name = 'WrongAccount'; } }
export class Unsupported extends Error { constructor(what: string) { super(`${what} is not available on this connection`); this.name = 'Unsupported'; } }

/** Plain-language message for any error the UI can meet. Never leaks hex or stack text. */
export function describeError(e: unknown): string {
  if (e instanceof ChainRevert) {
    switch (e.code) {
      case 'IntentNotFound': return 'Set your agent’s spending limits first.';
      case 'IntentExpired': return 'Your agent’s limits have expired. Sign new limits.';
      case 'NotAuthorized': return 'This account isn’t allowed to do that.';
      case 'OwnerPaused': return 'Payments are paused. Resume them first.';
      case 'PayeeNotRegistered': return 'The payee hasn’t registered a payout wallet yet.';
      case 'ZeroAmount': return 'The amount can’t be zero.';
      case 'ExceedsPerInvoiceCap': return 'That’s over the per-invoice limit.';
      case 'ExceedsDailyCap': return 'That would pass today’s limit.';
      case 'InvoiceAlreadyPaid': return 'This invoice has already been paid.';
      case 'TransferFailed': return 'The transfer failed. Nothing was sent.';
      case 'ZeroAddress': return 'That address isn’t valid.';
      case 'AlreadyRegistered': return 'This payee already has a payout wallet.';
      case 'NotRegistered': return 'No payout wallet is registered for this account.';
      case 'InvalidSignature': return 'That signature didn’t come from the current payout wallet.';
      case 'NoPendingRecovery': return 'There is no recovery waiting.';
      case 'RecoveryTooEarly': return 'The 72-hour wait isn’t over yet.';
      case 'NotCurrentWallet': return 'Only the current payout wallet can do that.';
      case 'PayeeNotApproved': return 'Your agent can only pay payees you have paid or approved yourself.';
      case 'NotPayee': return 'Only the payee can start a recovery of their own wallet.';
      case 'RecoveryPending': return 'A wallet recovery is already in progress for this payee.';
      case 'AgentNotFound': return 'That agent isn’t registered.';
      case 'InsufficientAllowance': return 'The router isn’t allowed to spend enough. Raise the spending allowance.';
      case 'InsufficientBalance': return 'There isn’t enough balance to pay this.';
    }
  }
  if (e instanceof UserRejected) return 'You cancelled in your wallet. Nothing was sent.';
  if (e instanceof NoWallet) return 'No wallet found in this browser. Install or unlock a wallet (for example MetaMask), or use the demo instead.';
  if (e instanceof WrongNetwork) return `Switch your wallet to ${e.expected}.`;
  if (e instanceof WrongAccount) return `This business belongs to account ${short(e.expected)}. Switch to that account in your wallet, then try again.`;
  if (e instanceof Unsupported) return e.message;
  return 'Something went wrong. Nothing was sent.';
}
