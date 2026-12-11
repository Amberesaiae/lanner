// TypeScript port of crates/lanner-policy/src/lib.rs (decide + router_guard).
// Same checks, same order, same reason strings. Amounts are decimal strings
// (u128 minor units) — parsed as BigInt; times are milliseconds.
// The Rust crate remains the reference implementation; this port exists
// because Workers cannot run the Axum server, and the WASM build of
// lanner-policy is the follow-up that replaces this file (see docs/cloudflare.md).
// Do not change the check order here without changing lib.rs to match.

export type HoldReason =
  | "unregistered"
  | "wallet-mismatch"
  | "recent-change"
  | "recovery-pending"
  | "new-payee"
  | "over-limit"
  | "daily-cap"
  | "funds"
  | "agent-inactive";

export type Decision = { pay: true } | { pay: false; reason: HoldReason };

export interface Intent {
  maxPerInvoice: string;
  maxPerDay: string;
  expiry: number;
}

export interface DecideInput {
  now: number;
  recentChangeMs: number;
  paused: boolean;
  intent: Intent | null;
  registered: boolean;
  payoutWallet: string | null;
  recovery: boolean;
  claimedWallet: string | null;
  history: { kind: "registered" | "rotated" | "recovered"; at: number }[];
  paidBefore: boolean;
  amount: string;
  spentToday: string;
  balance: string;
  allowance: string;
}

const amt = (s: string): bigint => BigInt(s);

export function decide(c: DecideInput): Decision {
  const hold = (reason: HoldReason): Decision => ({ pay: false, reason });
  const intent = c.intent;
  if (!intent || c.paused || c.now > intent.expiry) return hold("agent-inactive");
  const wallet = c.payoutWallet;
  if (!wallet || wallet === "" || !c.registered) return hold("unregistered");
  if (amt(c.amount) > amt(c.allowance) || amt(c.amount) > amt(c.balance)) return hold("funds");
  if (c.recovery) return hold("recovery-pending");
  if (c.claimedWallet && c.claimedWallet !== "" && c.claimedWallet.toLowerCase() !== wallet.toLowerCase()) {
    return hold("wallet-mismatch");
  }
  const last = [...c.history].reverse().find((e) => e.kind !== "registered");
  if (last) {
    const recent = c.now >= last.at ? c.now - last.at < c.recentChangeMs : true;
    if (recent) return hold("recent-change");
  }
  if (!c.paidBefore) return hold("new-payee");
  if (amt(c.amount) > amt(intent.maxPerInvoice)) return hold("over-limit");
  if (amt(c.spentToday) + amt(c.amount) > amt(intent.maxPerDay)) return hold("daily-cap");
  return { pay: true };
}

export type RouterError =
  | "IntentNotFound"
  | "NotAuthorized"
  | "OwnerPaused"
  | "IntentExpired"
  | "ZeroAmount"
  | "ExceedsPerInvoiceCap"
  | "PayeeNotRegistered"
  | "PayeeNotApproved"
  | "InvoiceAlreadyPaid"
  | "ExceedsDailyCap";

export interface RouterInput {
  now: number;
  caller: "owner" | "agent" | "other";
  intent: Intent | null;
  paused: boolean;
  amount: string;
  payeeRegistered: boolean;
  payeeApproved: boolean;
  invoicePaid: boolean;
  spentToday: string;
}

export function routerGuard(r: RouterInput): { ok: true } | { ok: false; error: RouterError } {
  const err = (error: RouterError) => ({ ok: false as const, error });
  const i = r.intent;
  if (!i) return err("IntentNotFound");
  if (r.caller === "other") return err("NotAuthorized");
  if (r.paused) return err("OwnerPaused");
  if (r.now > i.expiry) return err("IntentExpired");
  if (amt(r.amount) === 0n) return err("ZeroAmount");
  if (amt(r.amount) > amt(i.maxPerInvoice)) return err("ExceedsPerInvoiceCap");
  if (!r.payeeRegistered) return err("PayeeNotRegistered");
  if (r.caller !== "owner" && !r.payeeApproved) return err("PayeeNotApproved");
  if (r.invoicePaid) return err("InvoiceAlreadyPaid");
  if (amt(r.spentToday) + amt(r.amount) > amt(i.maxPerDay)) return err("ExceedsDailyCap");
  return { ok: true };
}
