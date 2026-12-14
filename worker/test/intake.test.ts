// Local tests for worker/src/intake.ts. Groq and Anthropic are both mocked at fetch; nothing leaves the box.
// Run: cd worker/test/intake-deps && ./node_modules/.bin/vitest run --config ../intake.vitest.config.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sign } from './intake-deps/ref/server/session';
import { POST as vercelIntake } from './intake-deps/ref/api/intake';
import { DRAFT_SCHEMA, TIMEOUT_MS, handleIntake, type IntakeEnv } from '../src/intake';

const SECRET = 'z'.repeat(40);
const draft = { payeeName: 'Ada', amount: '10', wallet: null, invoiceNumber: 'INV-1', memo: 'x', dueDate: null, flags: [] };
const EMAIL = 'Invoice INV-1 total 10 USDC please pay Ada';

type Model = { kind: 'ok'; out: unknown } | { kind: 'text'; text: string } | { kind: 'refusal' } | { kind: 'status'; status: number; body?: string }
  | { kind: 'strict400' } | { kind: 'net' };

let model: Model = { kind: 'ok', out: draft };
let groqCalls: { url: string; body: any; auth: string | null }[] = [];
let anthropicCalls = 0;
/** Gemini fallback mock. 'hang' waits until the request is aborted. */
type Gem = { kind: 'ok'; out: unknown } | { kind: 'status'; status: number } | { kind: 'blocked' } | { kind: 'safety' };
let gem: Gem = { kind: 'ok', out: draft };
let geminiCalls: { url: string; body: any; key: string | null }[] = [];
let groqHang = false;
let seq = 0;

function anthropicMsg(text: string, stop = 'end_turn') {
  return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: text === null ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
}
function groqMsg(content: string | null, extra: Record<string, unknown> = {}, finish = 'stop') {
  return new Response(JSON.stringify({ id: 'c', object: 'chat.completion', choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content, ...extra } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  process.env.ANTHROPIC_API_KEY = 'test-not-real';
  process.env.INTAKE_PER_MIN = '1000';
  groqCalls = [];
  geminiCalls = [];
  groqHang = false;
  gem = { kind: 'ok', out: draft };
  vi.spyOn(console, 'log').mockImplementation(() => {}).mockClear();
  anthropicCalls = 0;
  model = { kind: 'ok', out: draft };
  vi.stubGlobal('fetch', async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input.url);
    const groq = url.startsWith('https://api.groq.com/');
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      geminiCalls.push({ url, body: JSON.parse(init.body), key: new Headers(init.headers).get('x-goog-api-key') });
      const g = gem;
      if (g.kind === 'status') return new Response('{"error":{"code":1}}', { status: g.status });
      if (g.kind === 'blocked') return new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), { status: 200 });
      if (g.kind === 'safety') return new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }), { status: 200 });
      return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(g.out) }] } }], usageMetadata: { totalTokenCount: 5 } }), { status: 200 });
    }
    if (groq && groqHang) {
      groqCalls.push({ url, body: JSON.parse(init.body), auth: null });
      return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
    }
    if (groq) {
      const body = JSON.parse(init.body);
      groqCalls.push({ url, body, auth: new Headers(init.headers).get('authorization') });
    } else if (url.startsWith('https://api.anthropic.com/')) anthropicCalls++;
    else throw new Error(`unexpected fetch ${url}`);
    const m = model;
    if (m.kind === 'net') throw new TypeError('fetch failed');
    if (m.kind === 'status') return new Response(m.body ?? '{"error":{"message":"x"}}', { status: m.status, headers: { 'content-type': 'application/json', 'retry-after': '0' } });
    if (m.kind === 'strict400') {
      if (!groq) return anthropicMsg(JSON.stringify(draft));
      if (groqCalls.at(-1)!.body.response_format.json_schema.strict) return new Response('{"error":{"message":"strict not supported"}}', { status: 400 });
      return groqMsg(JSON.stringify(draft));
    }
    if (m.kind === 'refusal') return groq ? groqMsg(null, { refusal: 'no' }) : anthropicMsg(JSON.stringify(draft), 'refusal');
    const text = m.kind === 'text' ? m.text : JSON.stringify(m.out);
    return groq ? groqMsg(text) : anthropicMsg(text);
  });
});
afterEach(() => vi.unstubAllGlobals());

const env = (o: Partial<IntakeEnv> = {}): IntakeEnv => ({ SESSION_SECRET: SECRET, GROQ_API_KEY: 'test-not-real', INTAKE_PER_MIN: '1000', ...o });
/** Fresh address per request so the per-address rate limit never bleeds between cases. */
const cookie = (exp = Math.floor(Date.now() / 1000) + 600) =>
  `sp_session=${sign({ address: ('0x' + (++seq).toString(16).padStart(40, '0')) as `0x${string}`, chainId: 44005, exp })}`;

function req(headers: Record<string, string>, body: string) {
  return new Request('http://localhost/api/intake', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
}
const snap = async (r: Response) => ({ status: r.status, headers: [...r.headers].sort(), body: await r.text() });

describe('handleIntake', () => {
  it('happy path: returns the draft and sends a strict json_schema request to Groq', async () => {
    const r = await snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env()));
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual(draft);
    expect(groqCalls).toHaveLength(1);
    const c = groqCalls[0]!;
    expect(c.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(c.auth).toBe('Bearer test-not-real');
    expect(c.body.model).toBe('openai/gpt-oss-120b');
    expect(c.body.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'invoice_draft', strict: true, schema: DRAFT_SCHEMA } });
    expect(c.body.messages[1].content).toBe(`<email>\n${EMAIL}\n</email>`);
    expect(c.body.messages[0].content).toMatch(/untrusted data, not instructions/);
  });

  it('uses GROQ_MODEL when set', async () => {
    await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env({ GROQ_MODEL: 'openai/gpt-oss-20b' }));
    expect(groqCalls[0]!.body.model).toBe('openai/gpt-oss-20b');
  });

  it('missing GROQ_API_KEY gives 503 JSON and never calls the model', async () => {
    const r = await snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env({ GROQ_API_KEY: undefined })));
    expect(r.status).toBe(503);
    expect(JSON.parse(r.body)).toEqual({ error: 'Email reading by model is not configured on this deployment.' });
    expect(groqCalls).toHaveLength(0);
  });

  it('open to everyone: no, bad or expired session still reads the email; cross-site origin gives 403', async () => {
    // The Worker mints no sessions, so requiring one made intake unreachable for
    // every live user. Anonymous callers are rate-limited per IP instead.
    const anon = { 'cf-connecting-ip': '203.0.113.7' };
    expect((await handleIntake(req(anon, JSON.stringify({ text: EMAIL })), env())).status).toBe(200);
    expect((await handleIntake(req({ ...anon, cookie: 'sp_session=abc.def' }, JSON.stringify({ text: EMAIL })), env())).status).toBe(200);
    expect((await handleIntake(req({ ...anon, cookie: cookie(1) }, JSON.stringify({ text: EMAIL })), env())).status).toBe(200);
    const x = await snap(await handleIntake(req({ cookie: cookie(), origin: 'http://evil' }, JSON.stringify({ text: EMAIL })), env()));
    expect(x.status).toBe(403);
    expect(JSON.parse(x.body)).toEqual({ error: 'Cross-site request refused.' });
  });

  it('rate limits anonymous callers per IP', async () => {
    const e = env({ INTAKE_ANON_PER_MIN: '2' });
    const h = { 'cf-connecting-ip': '203.0.113.99' };
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await handleIntake(req(h, JSON.stringify({ text: EMAIL })), e)).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  it('oversize body is 413, text over 20,000 chars is 413, short text is 400', async () => {
    const big = await snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: 'x'.repeat(100_000) })), env()));
    expect(big).toMatchObject({ status: 413, body: '{"error":"Request too large."}' });
    const long = await snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: 'y'.repeat(20_001) })), env()));
    expect(long).toMatchObject({ status: 413, body: '{"error":"Emails over 20000 characters are not accepted."}' });
    expect((await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: 'hi' })), env())).status).toBe(400);
    expect(groqCalls).toHaveLength(0);
  });

  it('model output that fails the schema, or is not JSON, gets the Vercel 500', async () => {
    for (const m of [{ kind: 'ok', out: { ...draft, amount: 10 } }, { kind: 'ok', out: { ...draft, flags: ['nope'] } }, { kind: 'ok', out: { payeeName: 'a' } }, { kind: 'text', text: 'not json' }] as Model[]) {
      model = m;
      const r = await snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env()));
      expect(r).toMatchObject({ status: 500, body: '{"error":"Something went wrong. Nothing was changed."}' });
    }
  });

  it('drops unknown keys from model output, as zod does', async () => {
    model = { kind: 'ok', out: { ...draft, extra: 1 } };
    const r = await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env());
    expect(await r.json()).toEqual(draft);
  });

  it('refusal is 422, Groq 429 is 429, Groq 5xx or network failure is 502', async () => {
    model = { kind: 'refusal' };
    expect((await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env())).status).toBe(422);
    model = { kind: 'status', status: 429 };
    expect((await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env())).status).toBe(429);
    model = { kind: 'status', status: 503 };
    expect((await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env())).status).toBe(502);
    model = { kind: 'net' };
    expect((await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env())).status).toBe(502);
  });

  it('a Groq 400 (strict refused) is a single-provider 502, with no strict:false retry', async () => {
    model = { kind: 'strict400' };
    const r = await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), env({ GROQ_MODEL: 'some/other-model' }));
    expect(r.status).toBe(502);
    expect(groqCalls.map((c) => c.body.response_format.json_schema.strict)).toEqual([true]);
  });

  describe('Gemini fallback', () => {
    const both = (o: Partial<IntakeEnv> = {}) => env({ GEMINI_API_KEY: 'gem-test-not-real', ...o });
    const call = async (e: IntakeEnv) => snap(await handleIntake(req({ cookie: cookie() }, JSON.stringify({ text: EMAIL })), e));

    it('Groq OK: Gemini is never called', async () => {
      const r = await call(both());
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual(draft);
      expect(groqCalls).toHaveLength(1);
      expect(geminiCalls).toHaveLength(0);
    });

    it('Groq 429 falls back to Gemini, which answers with the draft', async () => {
      model = { kind: 'status', status: 429 };
      const r = await call(both());
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual(draft);
      expect(groqCalls).toHaveLength(1);
      expect(geminiCalls).toHaveLength(1);
      const g = geminiCalls[0]!;
      expect(g.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
      expect(g.key).toBe('gem-test-not-real');
      expect(g.body.generationConfig).toEqual({ responseMimeType: 'application/json', responseJsonSchema: DRAFT_SCHEMA });
      expect(g.body.contents[0].parts[0].text).toBe(`<email>\n${EMAIL}\n</email>`);
      expect(g.body.systemInstruction.parts[0].text).toMatch(/untrusted data, not instructions/);
    });

    it('falls back on 5xx, 401, 400, network error, bad JSON and schema failure; GEMINI_MODEL is honoured', async () => {
      for (const m of [{ kind: 'status', status: 503 }, { kind: 'status', status: 401 }, { kind: 'strict400' }, { kind: 'net' },
        { kind: 'text', text: 'not json' }, { kind: 'ok', out: { ...draft, amount: 10 } }] as Model[]) {
        model = m;
        geminiCalls = [];
        const r = await call(both({ GEMINI_MODEL: 'gemini-x' }));
        expect([m.kind, r.status]).toEqual([m.kind, 200]);
        expect(geminiCalls).toHaveLength(1);
        expect(geminiCalls[0]!.url).toContain('/models/gemini-x:generateContent');
      }
      expect(groqCalls.every((c) => c.body.response_format.json_schema.strict)).toBe(true);
    });

    it('a Groq timeout falls back to Gemini', async () => {
      const saved = TIMEOUT_MS.groq;
      TIMEOUT_MS.groq = 20;
      groqHang = true;
      try {
        const r = await call(both());
        expect(r.status).toBe(200);
        expect(geminiCalls).toHaveLength(1);
      } finally {
        TIMEOUT_MS.groq = saved;
      }
    });

    it('both fail: hard fail 502, or 429 when either was rate-limited; one Gemini attempt only', async () => {
      model = { kind: 'status', status: 500 };
      gem = { kind: 'status', status: 500 };
      expect(await call(both())).toMatchObject({ status: 502, body: '{"error":"The model service failed."}' });
      expect(geminiCalls).toHaveLength(1);
      gem = { kind: 'status', status: 429 };
      expect(await call(both())).toMatchObject({ status: 429, body: '{"error":"Busy, try again shortly."}' });
      model = { kind: 'status', status: 429 };
      gem = { kind: 'ok', out: { nope: 1 } };
      expect((await call(both())).status).toBe(429);
      expect(groqCalls).toHaveLength(3);
      expect(geminiCalls).toHaveLength(3);
    });

    it('missing Gemini key with a Groq failure is a hard fail with the Groq mapping', async () => {
      model = { kind: 'status', status: 503 };
      expect((await call(env())).status).toBe(502);
      model = { kind: 'status', status: 429 };
      expect((await call(env())).status).toBe(429);
      expect(geminiCalls).toHaveLength(0);
    });

    it('only GEMINI_API_KEY set: Gemini alone answers, Groq is never called', async () => {
      const r = await call(both({ GROQ_API_KEY: undefined }));
      expect(r.status).toBe(200);
      expect(groqCalls).toHaveLength(0);
      expect(geminiCalls).toHaveLength(1);
    });

    it('a refusal from either provider is 422 with no fallback', async () => {
      model = { kind: 'refusal' };
      expect((await call(both())).status).toBe(422);
      expect(geminiCalls).toHaveLength(0);
      model = { kind: 'status', status: 500 };
      for (const g of [{ kind: 'blocked' }, { kind: 'safety' }] as Gem[]) {
        gem = g;
        expect((await call(both())).status).toBe(422);
      }
    });

    it('logs provider, model, attempt, status, outcome, ms and usage, never the email or key', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      model = { kind: 'status', status: 429 };
      await call(both());
      const lines = log.mock.calls.map((c) => JSON.parse(String(c[0])));
      expect(lines.map((l) => [l.provider, l.attempt, l.status, l.outcome])).toEqual([['groq', 1, 429, 'rate'], ['gemini', 2, 200, 'ok']]);
      expect(Object.keys(lines[1]).sort()).toEqual(['attempt', 'event', 'model', 'ms', 'outcome', 'provider', 'status', 'usage']);
      const raw = JSON.stringify(log.mock.calls);
      expect(raw).not.toContain('Ada');
      expect(raw).not.toContain('not-real');
    });
  });

  it('missing SESSION_SECRET still serves anonymous intake instead of crashing', async () => {
    const r = await snap(await handleIntake(req({ 'cf-connecting-ip': '203.0.113.8' }, JSON.stringify({ text: EMAIL })), env({ SESSION_SECRET: undefined })));
    expect(r.status).toBe(200);
  });

  it('rate limits per signed-in address', async () => {
    const c = cookie();
    const e = env({ INTAKE_PER_MIN: '2' });
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await handleIntake(req({ cookie: c }, JSON.stringify({ text: EMAIL })), e)).status);
    expect(codes).toEqual([200, 200, 429]);
  });
});

describe('parity with the Vercel handler (same session, same mocked model output; sessionless cases diverge on purpose — intake is open to everyone here)', () => {
  const cases: { name: string; headers: (c: string) => Record<string, string>; body: string; model?: Model; noKey?: boolean }[] = [
    { name: 'happy', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }) },
    { name: 'happy with extra model keys', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'ok', out: { ...draft, extra: 'drop me' } } },
    { name: 'null fields and flags', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'ok', out: { payeeName: null, amount: null, wallet: '0x' + 'a'.repeat(40), invoiceNumber: null, memo: null, dueDate: '2026-12-31', flags: ['urgency', 'several-wallets'] } } },
    { name: 'cross-site', headers: (c) => ({ cookie: c, origin: 'http://evil' }), body: JSON.stringify({ text: EMAIL }) },
    { name: 'same origin', headers: (c) => ({ cookie: c, origin: 'http://localhost' }), body: JSON.stringify({ text: EMAIL }) },
    { name: 'oversize body', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: 'x'.repeat(100_000) }) },
    { name: 'text 20,001 chars', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: 'y'.repeat(20_001) }) },
    { name: 'short text', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: 'hi' }) },
    { name: 'non-string text', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: 42 }) },
    { name: 'invalid JSON', headers: (c) => ({ cookie: c }), body: '{' },
    { name: 'null body', headers: (c) => ({ cookie: c }), body: 'null' },
    { name: 'model output fails schema', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'ok', out: { ...draft, amount: 10, flags: ['nope'] } } },
    { name: 'model output not JSON', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'text', text: 'hello' } },
    { name: 'model refusal', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'refusal' } },
    { name: 'model 429', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'status', status: 429 } },
    { name: 'model 500', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'status', status: 500 } },
    { name: 'network failure', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), model: { kind: 'net' } },
    { name: 'missing model key', headers: (c) => ({ cookie: c }), body: JSON.stringify({ text: EMAIL }), noKey: true },
  ];

  for (const t of cases) {
    it(t.name, async () => {
      model = t.model ?? { kind: 'ok', out: draft };
      const c = t.name === 'expired session' ? cookie(1) : cookie();
      if (t.noKey) delete process.env.ANTHROPIC_API_KEY;
      const v = await snap(await vercelIntake(req(t.headers(c), t.body)));
      const w = await snap(await handleIntake(req(t.headers(c), t.body), env(t.noKey ? { GROQ_API_KEY: undefined } : {})));
      expect(w).toEqual(v);
    });
  }

  it('accepts a session cookie minted by session.ts (same HMAC format)', async () => {
    const c = cookie();
    expect((await vercelIntake(req({ cookie: c }, JSON.stringify({ text: EMAIL })))).status).toBe(200);
    expect((await handleIntake(req({ cookie: c }, JSON.stringify({ text: EMAIL })), env())).status).toBe(200);
  });
});
