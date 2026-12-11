// Runs the real worker/src/index.ts, with its policy import swapped to the WASM build,
// inside workerd (via Miniflare) with a local D1. Local only: nothing leaves the box.
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const repo = new URL("../../", import.meta.url).pathname;
const out = new URL("./gen/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
cpSync(`${repo}worker/src`, `${out}src`, { recursive: true });
cpSync(`${repo}target/wasm32-unknown-unknown/release/lanner_policy_wasm.wasm`, `${out}src/lanner_policy_wasm.wasm`);
const index = readFileSync(`${out}src/index.ts`, "utf8").replace(`from "./policy";`, `from "./policy-wasm.ts";`);
if (!index.includes("./policy-wasm.ts")) throw new Error("import swap did not apply");
writeFileSync(`${out}src/index.ts`, index);
await build({ entryPoints: [`${out}src/index.ts`], bundle: true, format: "esm", outfile: `${out}worker.js`, external: ["*.wasm"], logLevel: "error" });
cpSync(`${out}src/lanner_policy_wasm.wasm`, `${out}lanner_policy_wasm.wasm`);

const mf = new Miniflare({
  modulesRoot: out,
  modules: [
    { type: "ESModule", path: `${out}worker.js` },
    { type: "CompiledWasm", path: `${out}lanner_policy_wasm.wasm` },
  ],
  compatibilityDate: "2026-08-01", // newest this local workerd supports; wrangler.toml says 2026-12-01,
  d1Databases: { DB: "lanner-local" },
  r2Buckets: { MEDIA: "lanner-media-local" },
  serviceBindings: { ASSETS: () => new Response("not found", { status: 404 }) },
});
const db = await mf.getD1Database("DB");
for (const stmt of readFileSync(`${repo}worker/migrations/0001_audit.sql`, "utf8").split(";").map((s) => s.trim()).filter(Boolean)) {
  await db.prepare(stmt).run();
}
const fx = (f) => JSON.parse(readFileSync(`${repo}crates/lanner-policy/fixtures/${f}`, "utf8"));
let pass = 0, fail = 0;
for (const [route, file] of [["decide", "decide.json"], ["router-guard", "router.json"]]) {
  for (const c of fx(file)) {
    const res = await mf.dispatchFetch(`http://lanner.local/api/${route}`, { method: "POST", body: JSON.stringify(c.input) });
    const text = await res.text();
    if (res.status === 200 && text === JSON.stringify(c.expected)) pass++;
    else { fail++; if (fail <= 5) console.log("FAIL", route, c.name, res.status, text); }
  }
}
const bad = await mf.dispatchFetch("http://lanner.local/api/decide", { method: "POST", body: JSON.stringify({ now: -1 }) });
console.log(`workerd fixtures via HTTP: pass=${pass} fail=${fail}`);
console.log(`bad input -> ${bad.status} ${await bad.text()}`);
const rows = await db.prepare("select count(*) as n from audit_log").first();
console.log(`audit_log rows written: ${rows.n}`);
await mf.dispose();
process.exit(fail || bad.status !== 400 ? 1 : 0);
