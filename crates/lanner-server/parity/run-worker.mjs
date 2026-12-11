// Runs the unmodified Worker (index.ts + policy.ts) inside workerd via Miniflare with a local D1,
// sends a fixed request script, and writes every response plus the final audit table to gen/worker-trace.json.
// Local only: nothing leaves the box. Worker source: $LANNER_WORKER_DIR (default ../../worker).
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerDir = path.resolve(process.env.LANNER_WORKER_DIR ?? path.join(here, "../../../worker"));
const fixtureDir = path.join(here, "../../lanner-policy/fixtures");
const gen = path.join(here, "gen");
mkdirSync(gen, { recursive: true });

// The Worker imports the Rust policy as a .wasm module; workerd takes it as a separate CompiledWasm module part,
// the same way the deploy uploads it ("./policy.wasm" next to the bundle).
const wasmExternal = { name: "wasm-external", setup(b) { b.onResolve({ filter: /\.wasm$/ }, () => ({ path: "./policy.wasm", external: true })); } };
await build({ entryPoints: [path.join(workerDir, "src/index.ts")], bundle: true, format: "esm", outfile: path.join(gen, "worker.js"), logLevel: "error", plugins: [wasmExternal] });
copyFileSync(path.join(workerDir, "wasm/policy.wasm"), path.join(gen, "policy.wasm"));

const mf = new Miniflare({
  modules: [{ type: "ESModule", path: path.join(gen, "worker.js") }, { type: "CompiledWasm", path: path.join(gen, "policy.wasm") }],
  compatibilityDate: "2026-08-01", // newest this local workerd supports; wrangler.toml says 2026-12-01
  d1Databases: { DB: "lanner-parity" },
  r2Buckets: { MEDIA: "lanner-media-parity" },
  serviceBindings: { ASSETS: () => new Response("not found", { status: 404 }) },
});
const db = await mf.getD1Database("DB");
for (const stmt of readFileSync(path.join(workerDir, "migrations/0001_audit.sql"), "utf8").split(";").map((s) => s.trim()).filter(Boolean)) {
  await db.prepare(stmt).run();
}
const count = async () => (await db.prepare("select count(*) as n from audit_log").first()).n;

const fx = (f) => JSON.parse(readFileSync(path.join(fixtureDir, f), "utf8"));
const reverseKeys = (v) =>
  Array.isArray(v) ? v.map(reverseKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverseKeys(x)]))
  : v;

const script = [];
const add = (name, method, p, body = null, extra = {}) => script.push({ name, method, path: p, body, ...extra });

// 1. Valid inputs: every fixture, in order. Audit chain must match row for row.
const routes = [["decide", "decide.json"], ["router-guard", "router.json"]];
for (const [route, file] of routes) for (const c of fx(file)) add(`${route}: ${c.name}`, "POST", `/api/${route}`, JSON.stringify(c.input));
// 2. Same inputs, keys reversed: the audit body must keep the client's key order.
for (const [route, file] of routes) for (const c of fx(file).slice(0, 25)) add(`${route} reversed keys: ${c.name}`, "POST", `/api/${route}`, JSON.stringify(reverseKeys(c.input)));
// 3. Extra fields JSON.stringify reorders or reformats.
const base = fx("decide.json")[0].input;
// Appended as raw text: JSON.stringify would reorder or reformat these before they leave the client.
const withRaw = (raw) => JSON.stringify(base).replace(/}$/, `,${raw}}`);
add("extra integer-like keys", "POST", "/api/decide", withRaw('"zeta":1,"10":"ten","2":"two","007":"x"'));
add("extra raw number forms", "POST", "/api/decide", withRaw('"a":1.0,"b":1E2,"c":-0,"d":0.10,"e":100000000000000000000000,"f":1e-7,"g":5e-324,"h":12345678901234567890,"i":[1.50,-0.0]'));
add("extra unicode and escapes", "POST", "/api/decide", JSON.stringify({ ...base, note: "é\u0001\u001f\"\\/ \u2028 😀" }));
add("duplicate keys, last wins", "POST", "/api/decide", JSON.stringify(base).replace('"paused":false', '"paused":true,"paused":false'));
// 4. Errors both servers agree on.
add("invalid JSON", "POST", "/api/decide", "{nope");
add("empty body", "POST", "/api/router-guard", "");
add("null body", "POST", "/api/decide", "null");
add("string amount not a number", "POST", "/api/decide", JSON.stringify({ ...base, amount: "abc" }));
add("GET on a POST route", "GET", "/api/decide");
add("POST on a GET route", "POST", "/api/audit", "{}");
add("unknown api path", "GET", "/api/nope");
add("healthz", "GET", "/api/healthz", null, { volatile: ["time"] });
// 5. Audit reads, including the limit parser.
for (const q of ["", "?limit=5", "?limit=0", "?limit=-3", "?limit=999", "?limit=zzz", "?limit=0x10", "?limit=1e1", "?limit=%207%20", "?limit=Infinity", "?limit=3&limit=9", "?limit=2.5"]) {
  add(`audit ${q || "(default)"}`, "GET", `/api/audit${q}`, null, { volatile: ["created_at"] });
}
// 6. Where the Rust server is deliberately stricter. Run last: the Worker audits these, Rust rejects them.
const divergent = { divergent: true };
add("divergent: decide {}", "POST", "/api/decide", "{}", divergent);
add("divergent: router-guard {}", "POST", "/api/router-guard", "{}", divergent);
add("divergent: decide amount empty string", "POST", "/api/decide", JSON.stringify({ ...base, amount: "" }), divergent);
add("divergent: decide amount -1", "POST", "/api/decide", JSON.stringify({ ...base, amount: "-1" }), divergent);

const trace = [];
for (const s of script) {
  const before = await count();
  const res = await mf.dispatchFetch(`http://lanner.local${s.path}`, { method: s.method, body: s.body });
  const text = await res.text();
  const audited = (await count()) > before;
  trace.push({ ...s, status: res.status, text, audited });
}
const rows = (await db.prepare("select id, created_at, kind, body, hash, prev_hash from audit_log order by id").all()).results;
writeFileSync(path.join(gen, "worker-trace.json"), JSON.stringify({ trace, rows }));
console.log(`worker trace: ${trace.length} requests, ${rows.length} audit rows -> gen/worker-trace.json`);
await mf.dispose();
process.exit(0);
