// Lanner Worker (menamber25 Cloudflare account).
// - Serves the Vite SPA from Static Assets (ASSETS binding) with SPA fallback.
// - POST /api/decide        -> deterministic policy decision (see policy.ts)
// - POST /api/router-guard  -> on-chain router guard mirror (read-only check)
// - GET  /api/audit?limit=  -> recent audit-log rows (hash-chained)
// - GET  /api/healthz       -> liveness
// - POST /api/intake        -> email -> invoice draft (Groq, Gemini fallback; signed-in only, see intake.ts)
// Every decision is appended to D1 `lanner` (audit_log), hash-chained to the
// previous row. No private keys live here: signing stays client-side
// (ConnectKit/wallet); this Worker never signs and never holds AGENT_PRIVATE_KEY.

import { decide, routerGuard, type DecideInput, type RouterInput } from "./policy-wasm.ts";
import { handleIntake, type IntakeEnv } from "./intake";

// Minimal Workers runtime shapes (no @cloudflare/workers-types dependency).
interface D1Prepared {
  bind(...args: unknown[]): D1Prepared;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(query: string): D1Prepared;
}
interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
interface R2Bucket {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<unknown>;
}

interface Env extends IntakeEnv {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function audit(env: Env, kind: string, input: unknown, output: unknown): Promise<void> {
  try {
    const prev = await env.DB.prepare(
      "select hash from audit_log order by id desc limit 1",
    ).first<{ hash: string }>();
    const prevHash = prev?.hash ?? "genesis";
    const body = JSON.stringify({ kind, input, output, at: Date.now() });
    const hash = await sha256Hex(prevHash + body);
    await env.DB.prepare(
      "insert into audit_log (prev_hash, hash, kind, body) values (?1, ?2, ?3, ?4)",
    ).bind(prevHash, hash, kind, body).run();
  } catch (e) {
    console.error("audit write failed", e);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/healthz") {
      return json({ ok: true, service: "lanner", time: new Date().toISOString() });
    }

    if (url.pathname === "/api/decide" && request.method === "POST") {
      let input: DecideInput;
      try {
        input = (await request.json()) as DecideInput;
      } catch {
        return json({ error: "invalid JSON" }, 400);
      }
      let decision;
      try {
        decision = decide(input);
      } catch {
        return json({ error: "invalid input" }, 400);
      }
      await audit(env, "decide", input, decision);
      return json(decision);
    }

    if (url.pathname === "/api/router-guard" && request.method === "POST") {
      let input: RouterInput;
      try {
        input = (await request.json()) as RouterInput;
      } catch {
        return json({ error: "invalid JSON" }, 400);
      }
      let out;
      try {
        out = routerGuard(input);
      } catch {
        return json({ error: "invalid input" }, 400);
      }
      await audit(env, "router-guard", input, out);
      return json(out);
    }

    if (url.pathname === "/api/audit" && request.method === "GET") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 20) || 20, 1), 100);
      const rows = await env.DB.prepare(
        "select id, created_at, kind, body, hash, prev_hash from audit_log order by id desc limit ?1",
      ).bind(limit).all();
      return json({ rows: rows.results });
    }

    if (url.pathname === "/api/intake" && request.method === "POST") return handleIntake(request, env);

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "not found" }, 404);
    }

    // Static UI (Vite dist uploaded as Worker assets). SPA fallback to /index.html.
    try {
      let res = await env.ASSETS.fetch(request);
      if (res.status === 404) {
        res = await env.ASSETS.fetch(new Request(new URL("/index.html", url), request));
      }
      return res;
    } catch {
      return json(
        { service: "lanner", status: "api-only — static assets not uploaded yet (see docs/cloudflare.md)" },
        200,
      );
    }
  },
};
