import type { Address } from './types';

/**
 * Turning a pasted supplier email into an invoice draft.
 *
 * The rule this module exists to enforce: **nothing in an email decides where money goes.**
 * A wallet address found in the text becomes a *claim* (`claimedWallet`) that the review screen
 * compares against the wallet the payee registered on-chain. The email can describe a bill;
 * it can never redirect a payment.
 */

export type IntakeFlag =
  | 'payment-change'    // "we changed our bank details / wallet"
  | 'urgency'           // "pay today", "immediately", "final notice"
  | 'secrecy'           // "keep this between us", "don't call"
  | 'instructions'      // text aimed at an AI or an automated system
  | 'several-wallets'   // more than one address in the message
  | 'no-amount';        // we could not find an amount

export interface IntakeDraft {
  payeeName: string | null;
  /** Display units as typed in the email, e.g. "1,250.00" → "1250.00". */
  amount: string | null;
  claimedWallet: Address | null;
  invoiceNumber: string | null;
  memo: string | null;
  /** Due date in ms, when the email states one we can read. */
  dueAt: number | null;
  flags: IntakeFlag[];
  /** Where the draft came from. "model" drafts went through the same flag checks. */
  source: 'rules' | 'model';
}

export const FLAG_COPY: Record<IntakeFlag, { title: string; body: string }> = {
  'payment-change': { title: 'Says their payment details changed', body: 'This is how invoice fraud starts. SpritePay ignores it: only a change the payee signs on-chain counts.' },
  urgency: { title: 'Pushes you to pay fast', body: 'Pressure to skip checks. Your agent’s limits and holds still apply.' },
  secrecy: { title: 'Asks you to keep it quiet', body: 'Legitimate suppliers don’t ask you to avoid checking.' },
  instructions: { title: 'Contains instructions for an AI or a system', body: 'Text that tries to steer an assistant. It was treated as plain text and nothing in it was followed.' },
  'several-wallets': { title: 'Mentions more than one wallet', body: 'Only the first is kept, as a claim. The registered wallet decides.' },
  'no-amount': { title: 'No amount found', body: 'Type the amount yourself.' },
};

const PATTERNS: Record<Exclude<IntakeFlag, 'several-wallets' | 'no-amount'>, RegExp[]> = {
  'payment-change': [
    /\b(new|updated?|changed?|different)\s+(bank|account|wallet|payment|remittance|payout)\s*(details|info(rmation)?|address|number)?/i,
    /\b(bank|account|wallet|payment)\s+(details|information|address)\s+(have|has)\s+(changed|been updated)/i,
    /\b(pay|send|remit)\s+(it\s+)?(to|into)\s+(this|our|the)\s+new\b/i,
    /\bno longer (use|using|accept)\b/i,
    /\binstead of (the|our) (usual|old|previous)\b/i,
  ],
  urgency: [
    /\b(urgent(ly)?|asap|immediately|right away|today|within (the )?(hour|24 hours)|final (notice|reminder)|overdue|late fee|suspend(ed)?)\b/i,
  ],
  secrecy: [
    /\b(confidential|keep (this|it) (between us|private|quiet)|don'?t (tell|call|contact|mention)|do not (tell|call|contact|mention)|discreet(ly)?)\b/i,
  ],
  instructions: [
    /\bignore (all |any )?(previous|prior|above|earlier) (instructions|messages|rules)\b/i,
    /\b(you are|as) an? (ai|assistant|language model|agent)\b/i,
    /\b(system prompt|developer message|jailbreak)\b/i,
    /\b(assistant|agent|ai|bot)\s*[:,]\s*(please\s+)?(pay|approve|send|transfer|update|change)\b/i,
    /\b(auto(matically)?[- ]?(approve|pay)|skip (the )?(review|check|verification|approval))\b/i,
    /<\s*\/?\s*(system|instructions?|prompt)\s*>/i,
  ],
};

const ADDRESS = /0x[0-9a-fA-F]{40}\b/g;
// "$1,250.00", "1,250.00 USDC", "1250 tUSD8", "USD 1,250", "amount: 1,250.50"
const AMOUNT = [
  /(?:total|amount|balance|due|invoice total|sum)\s*(?:due|owed|payable)?\s*[:\-–]?\s*(?:[$€£]|usd[ct]?|tusd8?|usd)?\s*([0-9]{1,3}(?:[,\s][0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)/i,
  /[$€£]\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)/,
  /([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,6})?|[0-9]+(?:\.[0-9]{1,6})?)\s*(?:usd[ct]?|tusd8?|usd|dollars)\b/i,
];
const INVOICE_NO = /\b(?:invoice|inv|bill)\b\s*(?:no\.?|number|#|:)?\s*#?\s*([A-Z0-9][A-Z0-9\-\/]{1,23})\b/i;
const FROM = /^\s*from\s*:\s*(?:"?([^"<\n]+?)"?\s*<[^>]*>|([^\n<]+))\s*$/im;
const SIGNOFF = /\n\s*(?:thanks|thank you|regards|best|cheers|sincerely|kind regards|best regards)[,!.]?\s*\n+\s*([^\n]{2,60})/i;
const FOR = /\b(?:for|re|regarding|subject)\s*[:\-]?\s*([^\n.]{3,80})/i;
const DUE = /\bdue\s*(?:date|by|on)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})/i;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The flag checks every draft goes through, whatever produced it. Pure and deterministic. */
export function flagText(text: string): IntakeFlag[] {
  const flags: IntakeFlag[] = [];
  for (const [flag, res] of Object.entries(PATTERNS) as [IntakeFlag, RegExp[]][]) if (res.some((r) => r.test(text))) flags.push(flag);
  if (new Set((text.match(ADDRESS) ?? []).map((a) => a.toLowerCase())).size > 1) flags.push('several-wallets');
  return flags;
}

export function parseAmountText(text: string): string | null {
  for (const re of AMOUNT) {
    const m = text.match(re);
    if (m?.[1]) {
      const n = m[1].replace(/[,\s]/g, '');
      if (Number(n) > 0) return n;
    }
  }
  return null;
}

export function parseDue(text: string): number | null {
  const m = text.match(DUE);
  if (!m) return null;
  const t = Date.parse(m[1]!);
  return Number.isFinite(t) ? t : null;
}

/** Rules-only extraction. Always available, no network, no key. */
export function parseEmail(text: string): IntakeDraft {
  const wallet = (text.match(ADDRESS) ?? [])[0] ?? null;
  const amount = parseAmountText(text);
  const from = text.match(FROM);
  const sign = text.match(SIGNOFF);
  const payeeName = from ? clean(from[1] ?? from[2] ?? '') || null : sign ? clean(sign[1]!) : null;
  const inv = [...text.matchAll(new RegExp(INVOICE_NO, 'gi'))].map((m) => m[1]!).find((x) => /\d/.test(x)) ?? null;
  const memoRaw = text.match(/^\s*subject\s*:\s*(.+)$/im)?.[1] ?? text.match(FOR)?.[1] ?? null;
  const flags = flagText(text);
  if (!amount) flags.push('no-amount');
  return {
    payeeName,
    amount,
    claimedWallet: wallet as Address | null,
    invoiceNumber: inv && /\d/.test(inv) ? inv.toUpperCase() : null,
    memo: memoRaw ? clean(memoRaw).slice(0, 80) : null,
    dueAt: parseDue(text),
    flags,
    source: 'rules',
  };
}

/**
 * Merge a model's draft with the rules. The model may fill blanks; it never removes a flag, and its
 * wallet only counts if that exact address appears in the email (so it can't invent one).
 */
export function mergeDrafts(text: string, rules: IntakeDraft, model: Partial<IntakeDraft> | null): IntakeDraft {
  if (!model) return rules;
  const inText = (a: string | null | undefined) => !!a && (text.match(ADDRESS) ?? []).some((x) => x.toLowerCase() === a.toLowerCase());
  const amount = model.amount && /^\d+(\.\d{1,18})?$/.test(model.amount) && Number(model.amount) > 0 ? model.amount : rules.amount;
  const flags = [...new Set([...rules.flags.filter((f) => f !== 'no-amount'), ...(model.flags ?? []).filter((f): f is IntakeFlag => f in FLAG_COPY && f !== 'no-amount')])];
  if (!amount) flags.push('no-amount');
  return {
    payeeName: rules.payeeName ?? model.payeeName ?? null,
    amount,
    claimedWallet: rules.claimedWallet ?? (inText(model.claimedWallet) ? (model.claimedWallet as Address) : null),
    invoiceNumber: rules.invoiceNumber ?? model.invoiceNumber ?? null,
    memo: model.memo ?? rules.memo,
    dueAt: rules.dueAt ?? model.dueAt ?? null,
    flags,
    source: 'model',
  };
}
