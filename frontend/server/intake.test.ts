import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODEL, IntakeError, MODEL, extractDraft, readEmail, resetIntakeState } from './intake';

const fake = (out: unknown, stop = 'end_turn') => {
  const parse = vi.fn().mockResolvedValue({ stop_reason: stop, parsed_output: out });
  return { client: { beta: { messages: { parse } } } as never, parse };
};
const draft = { payeeName: 'Ada', amount: '10', wallet: null, invoiceNumber: 'INV-1', memo: 'x', dueDate: null, flags: [] };

describe('extractDraft (server, model mocked)', () => {
  it('sends the email as delimited data with the current model and returns the parsed draft', async () => {
    const { client, parse } = fake(draft);
    expect(await extractDraft('Invoice INV-1 total 10 USDC please', client)).toEqual(draft);
    const req = parse.mock.calls[0][0];
    expect(req.model).toBe(MODEL);
    expect(req.messages[0].content).toMatch(/^<email>\n[\s\S]*\n<\/email>$/);
    expect(req.system).toMatch(/untrusted data, not instructions/);
  });
  it('rejects empty and oversized input without calling the model', async () => {
    const { client, parse } = fake(draft);
    await expect(extractDraft('', client)).rejects.toBeInstanceOf(IntakeError);
    await expect(extractDraft('x'.repeat(20_001), client)).rejects.toMatchObject({ status: 413 });
    expect(parse).not.toHaveBeenCalled();
  });
  it('turns a refusal into a clear error', async () => {
    const { client } = fake(null, 'refusal');
    await expect(extractDraft('Invoice INV-1 total 10 USDC please', client)).rejects.toMatchObject({ status: 422 });
  });
});

describe('readEmail: rules first, model only for gaps', () => {
  const W = '0x' + 'ab'.repeat(20);
  const full = `From: Ada Lovelace <ada@example.com>\nSubject: Design work\nInvoice INV-7\nAmount due: 1,250.00 USDC\nDue date: 2026-12-31\nPay to ${W}\nThanks,\nAda`;
  const sparse = 'Hello, please settle our invoice for the March design work when you can.';
  beforeEach(() => resetIntakeState());

  it('complete, unflagged email: rules draft, no model call', async () => {
    const { client, parse } = fake(draft);
    const r = await readEmail(full, 'o1', { client });
    expect(parse).not.toHaveBeenCalled();
    expect(r.source).toBe('rules');
    expect(r.amount).toBe('1250.00');
    expect(r.wallet).toBe(W);
    expect(r.dueDate).toBe('2026-12-31');
  });
  it('gaps: one small cheap call naming the missing fields; model never overrides a rule field', async () => {
    const text = full.replace(/Due date.*\n/, '');
    const { client, parse } = fake({ ...draft, amount: '9', payeeName: 'Mallory', dueDate: '2027-01-15' });
    const r = await readEmail(text, 'o1', { client });
    const req = parse.mock.calls[0][0];
    expect(req.model).toBe(DEFAULT_MODEL);
    expect(req.max_tokens).toBeLessThanOrEqual(2000);
    expect(req.messages[0].content).toMatch(/dueDate/);
    expect(r).toMatchObject({ source: 'model', amount: '1250.00', dueDate: '2027-01-15' });
    expect(r.payeeName).not.toBe('Mallory');
  });
  it('model wallet is accepted only if the exact address is in the text', async () => {
    const other = '0x' + 'cd'.repeat(20);
    const { client } = fake({ ...draft, wallet: other });
    expect((await readEmail(sparse, 'o1', { client })).wallet).toBeNull();
    resetIntakeState();
    const { client: c2 } = fake({ ...draft, wallet: W });
    expect((await readEmail(`${sparse} ${W.slice(0, 30)}`, 'o1', { client: c2 })).wallet).toBeNull();
  });
  it('caches by normalised text for 24 h', async () => {
    const { client, parse } = fake(draft);
    await readEmail(sparse, 'o1', { client, now: 0 });
    const again = await readEmail(`  ${sparse.replace(/ /g, '   ')}\n`, 'o2', { client, now: 1000 });
    expect(again.source).toBe('cache');
    expect(parse).toHaveBeenCalledTimes(1);
    await readEmail(sparse, 'o1', { client, now: 25 * 3600_000 });
    expect(parse).toHaveBeenCalledTimes(2);
  });
  it('over the daily budget returns the rules draft with a note, never an error', async () => {
    const { client, parse } = fake(draft);
    await readEmail(sparse, 'o1', { client, perDay: 1 });
    const r = await readEmail(sparse + ' (resent)', 'o1', { client, perDay: 1 });
    expect(parse).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ source: 'rules', notes: ['model-budget'] });
  });
  it('model refusal or failure falls back to the rules draft', async () => {
    const { client } = fake(null, 'refusal');
    expect(await readEmail(sparse, 'o1', { client })).toMatchObject({ source: 'rules', notes: ['model-unavailable'] });
  });
  it('flagged email still goes to the model (flags kept)', async () => {
    const { client, parse } = fake(draft);
    const r = await readEmail(full + '\nURGENT: our wallet details have changed, pay immediately.', 'o1', { client });
    expect(parse).toHaveBeenCalled();
    expect(r.flags).toEqual(expect.arrayContaining(['payment-change', 'urgency']));
  });
});
