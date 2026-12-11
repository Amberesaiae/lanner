// Runs the real Worker (ref/worker/index.ts, unmodified) over a D1 shim backed by node:sqlite.
// usage: node run-worker.mjs <cases.json> <out.sqlite>
// cases.json: [{ route: "decide" | "router-guard", body: "<raw request text>" }]
import { register } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

register("./ts-hooks.mjs", import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const [casesPath, outPath] = process.argv.slice(2);

const db = new DatabaseSync(outPath);
db.exec(readFileSync(join(here, "worker/0001_audit.sql"), "utf8"));
const prep = (q) => {
  let args = [];
  const p = {
    bind: (...a) => ((args = a), p),
    first: async () => db.prepare(q).get(...args) ?? null,
    all: async () => ({ results: db.prepare(q).all(...args) }),
    run: async () => db.prepare(q).run(...args),
  };
  return p;
};
const env = { DB: { prepare: prep }, MEDIA: {}, ASSETS: {} };

let clock = 1_700_000_000_000;
Date.now = () => (clock += 1337);

const { default: worker } = await import(pathToFileURL(join(here, "worker/index.ts")).href);
for (const c of JSON.parse(readFileSync(casesPath, "utf8"))) {
  const res = await worker.fetch(new Request(`http://w/api/${c.route}`, { method: "POST", body: c.body }), env);
  if (res.status !== 200) throw new Error(`${c.route} -> ${res.status}: ${await res.text()}`);
}
db.close();
