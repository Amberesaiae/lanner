import type { IntakeDraft } from '../../domain/intake';

/**
 * Optional: ask a server endpoint (frontend/api/intake.ts, which calls Claude) to read the email.
 * Off unless VITE_INTAKE_API is set. Any failure falls back to the rules-only draft: the app never
 * depends on it, and whatever it returns is merged under the rules (see domain/intake.mergeDrafts).
 */
export async function extractWithModel(url: string, text: string, timeoutMs = 20_000): Promise<Partial<IntakeDraft> | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: ctl.signal });
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const due = str(d.dueDate);
    return {
      payeeName: str(d.payeeName),
      amount: str(d.amount),
      claimedWallet: str(d.wallet) as IntakeDraft['claimedWallet'],
      invoiceNumber: str(d.invoiceNumber),
      memo: str(d.memo),
      dueAt: due && Number.isFinite(Date.parse(due)) ? Date.parse(due) : null,
      flags: Array.isArray(d.flags) ? (d.flags.filter((f) => typeof f === 'string') as IntakeDraft['flags']) : [],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
