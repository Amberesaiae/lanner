// Local workerd comparison: the WASM bundle (bundle/index.js + bundle/policy.wasm) vs the
// policy.ts baseline bundle (bundle/baseline/index.js), same requests, fresh local D1 each.
// Compares status, content-type and exact body text, then the audit rows each Worker wrote.
// Local only: nothing leaves the box.
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";

const worker = new URL("../../", import.meta.url).pathname;
const deps = "/workspace/lanner-wasm/parity/workerd-smoke/"; // only used for path notes
const bundle = `${worker}bundle`;
const fixtures = `${worker}wasm-src/lanner-policy/fixtures`;
const migration = readFileSync(`${worker}migrations/0001_audit.sql`, "utf8");

async function start(modules) {
  const mf = new Miniflare({
    modulesRoot: bundle,
    modules,
    compatibilityDate: "2026-08-01",
    d1Databases: { DB: "lanner-local" },
    r2Buckets: { MEDIA: "lanner-media-local" },
    serviceBindings: { ASSETS: () => new Response("not found", { status: 404 }) },
  });
  const db = await mf.getD1Database("DB");
  for (const s of migration.split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(s).run();
  return { mf, db };
}

const wasm = await start([
  { type: "ESModule", path: `${bundle}/index.js` },
  { type: "CompiledWasm", path: `${bundle}/policy.wasm` },
]);
const base = await start([{ type: "ESModule", path: `${bundle}/baseline/index.js` }]);

const fx = (f) => JSON.parse(readFileSync(`${fixtures}/${f}`, "utf8"));
const post = (body) => ({ method: "POST", body, headers: { "content-type": "application/json" } });

// [label, path, init, expectSame] ; expectSame=false marks documented out-of-contract input
const cases = [];
for (const c of fx("decide.json")) cases.push([`decide:${c.name}`, "/api/decide", post(JSON.stringify(c.input)), true, c.expected]);
for (const c of fx("router.json")) cases.push([`router:${c.name}`, "/api/router-guard", post(JSON.stringify(c.input)), true, c.expected]);
const good = fx("decide.json")[0].input;
const goodR = fx("router.json")[0].input;
cases.push(
  ["healthz", "/api/healthz", {}, true],
  ["audit empty", "/api/audit", {}, true],
  ["decide bad JSON", "/api/decide", post("{nope"), true],
  ["router bad JSON", "/api/router-guard", post("{nope"), true],
  ["decide GET", "/api/decide", {}, true],
  ["unknown api", "/api/nope", {}, true],
  ["root, no assets", "/", {}, true],
  ["decide missing fields", "/api/decide", post("{}"), false],
  ["decide amount empty", "/api/decide", post(JSON.stringify({ ...good, amount: "" })), false],
  ["decide amount negative", "/api/decide", post(JSON.stringify({ ...good, amount: "-1" })), false],
  ["decide amount number", "/api/decide", post(JSON.stringify({ ...good, amount: 500 })), false],
  ["decide now float", "/api/decide", post(JSON.stringify({ ...good, now: 1.5 })), false],
  ["router caller upper", "/api/router-guard", post(JSON.stringify({ ...goodR, caller: "OWNER" })), false],
);

async function hit(w, path, init) {
  const res = await w.mf.dispatchFetch(`http://lanner.local${path}`, init);
  return { status: res.status, type: res.headers.get("content-type"), text: await res.text() };
}
// Wall-clock fields differ between two runs by construction: healthz `time`, audit `created_at`,
// the `at` inside each audit body, and the hash chained from it. Normalize those, compare the rest byte for byte.
const norm = (path, text) => {
  if (path === "/api/healthz") return text.replace(/"time":"[^"]*"/, '"time":"<t>"');
  if (path.startsWith("/api/audit")) {
    const j = JSON.parse(text);
    for (const r of j.rows) {
      r.created_at = "<t>"; r.hash = "<h>"; r.prev_hash = "<h>";
      r.body = JSON.stringify({ ...JSON.parse(r.body), at: "<t>" });
    }
    return JSON.stringify(j);
  }
  return text;
};
const same = (path, a, b) => a.status === b.status && a.type === b.type && norm(path, a.text) === norm(path, b.text);

let pass = 0, fail = 0, fixtureOk = 0, fixtureN = 0;
const routes = { healthz: null, decide: null, router: null, audit: null };
for (const [label, path, init, expectSame, expected] of cases.filter((c) => c[3])) {
  const a = await hit(wasm, path, init), b = await hit(base, path, init);
  if (expected !== undefined) {
    fixtureN++;
    if (a.status === 200 && a.text === JSON.stringify(expected)) fixtureOk++;
    else console.log("FIXTURE MISMATCH", label, a.status, a.text, JSON.stringify(expected));
  }
  if (expectSame) {
    if (same(path, a, b)) pass++;
    else { fail++; console.log("DIFF", label, JSON.stringify(a), JSON.stringify(b)); }
  }
  if (label === "healthz") routes.healthz = a;
  if (label.startsWith("decide:") && !routes.decide) routes.decide = a;
  if (label.startsWith("router:") && !routes.router) routes.router = a;
}
// The out-of-contract cases run on separate fresh instances so they cannot add rows to the audit logs compared below.
const wasmBad = await start([
  { type: "ESModule", path: `${bundle}/index.js` },
  { type: "CompiledWasm", path: `${bundle}/policy.wasm` },
]);
const baseBad = await start([{ type: "ESModule", path: `${bundle}/baseline/index.js` }]);
for (const [label, path, init, expectSame] of cases.filter((c) => !c[3])) {
  const a = await hit(wasmBad, path, init), b = await hit(baseBad, path, init);
  console.log(`out-of-contract ${label}: wasm ${a.status} ${a.text} | policy.ts ${b.status} ${b.text}`);
}
await wasmBad.mf.dispose(); await baseBad.mf.dispose();

// audit after all in-contract cases
{
  const a = await hit(wasm, "/api/audit?limit=100", {}), b = await hit(base, "/api/audit?limit=100", {});
  if (same("/api/audit", a, b)) pass++; else { fail++; console.log("DIFF audit snapshot", a.text.slice(0, 300), b.text.slice(0, 300)); }
  routes.audit = a;
}
for (const q of ["", "?limit=5", "?limit=1000", "?limit=abc"]) {
  const a = await hit(wasm, `/api/audit${q}`, {}), b = await hit(base, `/api/audit${q}`, {});
  if (same("/api/audit", a, b)) pass++; else { fail++; console.log("DIFF audit", q, a.text.slice(0, 300), b.text.slice(0, 300)); }
  if (q === "") routes.audit = a;
}

// Audit chains: compare rows ignoring the timestamp inside body and the hash derived from it.
async function rows(w) {
  const r = await w.db.prepare("select id, kind, body, prev_hash, hash from audit_log order by id").all();
  return r.results.map((x) => ({ ...x, body: JSON.parse(x.body) }));
}
const ra = await rows(wasm), rb = await rows(base);
let chainOk = ra.length === rb.length && ra.length > 0;
for (let i = 0; chainOk && i < ra.length; i++) {
  const strip = ({ at, ...rest }) => JSON.stringify(rest);
  // prev_hash/hash embed wall-clock `at`, so compare content across Workers and linkage within each chain.
  chainOk = ra[i].kind === rb[i].kind && strip(ra[i].body) === strip(rb[i].body);
  if (i > 0) chainOk &&= ra[i].prev_hash === ra[i - 1].hash && rb[i].prev_hash === rb[i - 1].hash;
}
chainOk &&= ra[0].prev_hash === "genesis";

for (const [k, v] of Object.entries(routes)) console.log(`route ${k}: ${v.status} ${v.type} ${v.text.slice(0, 160)}`);
console.log(`fixtures via HTTP (wasm bundle vs expected): ${fixtureOk}/${fixtureN}`);
console.log(`wasm bundle vs policy.ts baseline, in-contract requests identical: pass=${pass} fail=${fail}`);
console.log(`audit_log rows: wasm=${ra.length} policy.ts=${rb.length}, same kinds/inputs/outputs/prev_hash chain: ${chainOk}`);
await wasm.mf.dispose(); await base.mf.dispose();
process.exit(fail || fixtureOk !== fixtureN || !chainOk ? 1 : 0);
