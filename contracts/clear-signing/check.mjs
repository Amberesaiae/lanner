// Validates the ERC-7730 descriptors against the real compiled ABIs and the contract's EIP-712 typehash.
// Run: NODE_PATH=$PWD/frontend/node_modules node contracts/clear-signing/check.mjs   (exit 1 on any problem)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.replace(/\/?$/, "/") : import.meta.url);
const { toFunctionSelector, keccak256, toHex, getAddress } = require("viem");
const here = new URL(".", import.meta.url);
const load = (p) => JSON.parse(readFileSync(new URL(p, here)));
const dep = load("../../deployments/44005.json");
let bad = 0;
const ok = (c, m) => { console.log(`${c ? "ok  " : "FAIL"} ${m}`); if (!c) bad++; };
const strip = (p) => p.replace(/^#\./, "").replace(/^@\./, "");

for (const [file, contract, addrKey] of [["SpritePayRouter.json", "SpritePayRouter", "router"], ["PayeeRegistry.json", "PayeeRegistry", "payeeRegistry"]]) {
  const d = load(file), real = load(`../out/${contract}.sol/${contract}.json`).abi;
  const realSel = new Map(real.filter((x) => x.type === "function").map((f) => [toFunctionSelector(f), f]));
  const dp = d.context.contract.deployments[0];
  ok(dp.chainId === dep.chainId && getAddress(dp.address) === getAddress(dep.contracts[addrKey]), `${file}: deployment matches deployments/44005.json (${dp.address})`);
  for (const [key, fmt] of Object.entries(d.display.formats)) {
    const sel = toFunctionSelector(`function ${key}`);
    const fn = realSel.get(sel);
    ok(!!fn, `${file}: ${key} -> ${sel} exists in compiled ABI`);
    if (!fn) continue;
    const params = new Set(fn.inputs.map((i) => i.name));
    for (const f of fmt.fields) ok(params.has(strip(f.path)), `${file}: ${fn.name} field "${f.path}" is a real parameter`);
    for (const r of fmt.required ?? []) ok(fmt.fields.some((f) => strip(f.path) === r), `${file}: ${fn.name} required "${r}" is displayed`);
    for (const f of fmt.fields) if (f.format === "tokenAmount") ok(d.metadata.constants?.token?.toLowerCase() === dep.token.address.toLowerCase(), `${file}: ${fn.name}.${f.path} token is tUSD8 ${dep.token.address}`);
  }
  const shown = new Set(Object.keys(d.display.formats).map((k) => toFunctionSelector(`function ${k}`)));
  for (const f of real.filter((x) => x.type === "function" && !["view", "pure"].includes(x.stateMutability)))
    ok(shown.has(toFunctionSelector(f)), `${file}: state-changing ${f.name} has a display format`);
}

const e = load("PayeeRegistry-rotate-eip712.json"), s = e.context.eip712.schemas[0];
const typeStr = `${s.primaryType}(${s.types[s.primaryType].map((t) => `${t.type} ${t.name}`).join(",")})`;
const src = readFileSync(new URL("../src/PayeeRegistry.sol", here), "utf8");
ok(src.includes(`keccak256("${typeStr}")`), `EIP-712: ${typeStr} matches _ROTATE_TYPEHASH in PayeeRegistry.sol (typehash ${keccak256(toHex(typeStr))})`);
ok(src.includes('keccak256(bytes("PayeeRegistry"))') && src.includes('keccak256(bytes("1"))') && e.context.eip712.domain.name === "PayeeRegistry" && e.context.eip712.domain.version === "1", "EIP-712: domain name/version match the contract");
ok(getAddress(e.context.eip712.domain.verifyingContract) === getAddress(dep.contracts.payeeRegistry), "EIP-712: verifyingContract is the deployed registry");
const names = new Set(s.types[s.primaryType].map((t) => t.name));
for (const f of e.display.formats.Rotate.fields) ok(names.has(strip(f.path)), `EIP-712: field "${f.path}" is in Rotate`);
console.log(bad ? `\n${bad} problem(s)` : "\nall descriptors check out");
process.exit(bad ? 1 : 0);
