// Regenerates the ERC-7730 descriptors from contracts/out ABIs. Run: node contracts/clear-signing/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
const here = new URL(".", import.meta.url);
const abiOf = (n) => JSON.parse(readFileSync(new URL(`../out/${n}.sol/${n}.json`, here))).abi;
const SCHEMA = "https://eips.ethereum.org/assets/eip-7730/erc7730-v1.schema.json";
const CHAIN = 44005, TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483";
const ROUTER = "0x5CD6c7332Ef056675b4de053eA419bC9311dC15d", REGISTRY = "0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed";
const owner = "Lanner", info = { legalName: "Lanner (hackathon project, unaudited)", url: "https://lanner.nora-gh.workers.dev" };
const addr = (path, label) => ({ path, label, format: "addressName", params: { types: ["eoa", "wallet", "contract"], sources: ["local", "ens"] } });
const amt = (path, label) => ({ path, label, format: "tokenAmount", params: { token: "$.metadata.constants.token" } });
const writes = (abi) => abi.filter((x) => x.type === "function" && !["view", "pure"].includes(x.stateMutability));
const sig = (f) => `${f.name}(${f.inputs.map((i) => `${i.type} ${i.name}`).join(",")})`;

const routerAbi = writes(abiOf("SpritePayRouter"));
const routerFormats = {
  pay: { intent: "Pay invoice", fields: [
    { path: "invoiceId", label: "Invoice ID (ASCII, zero-padded bytes32)", format: "raw" },
    amt("amount", "Amount"),
    addr("payee", "Payee (paid to their registered payout wallet)"),
    addr("owner", "Paying business") ], required: ["invoiceId", "amount", "payee", "owner"] },
  setIntent: { intent: "Let an agent pay invoices", fields: [
    addr("agent", "Agent"), amt("maxPerInvoice", "Max per invoice"), amt("maxPerDay", "Max per day (UTC)"),
    { path: "expiry", label: "Allowed until", format: "date", params: { encoding: "timestamp" } } ],
    required: ["agent", "maxPerInvoice", "maxPerDay", "expiry"] },
  clearIntent: { intent: "Stop the agent paying invoices", fields: [] },
  pause: { intent: "Pause all invoice payments", fields: [] },
  unpause: { intent: "Resume invoice payments", fields: [] },
  approvePayee: { intent: "Let the agent pay this payee", fields: [addr("payee", "Payee")], required: ["payee"] },
  revokePayee: { intent: "Stop the agent paying this payee", fields: [addr("payee", "Payee")], required: ["payee"] },
};
const regAbi = writes(abiOf("PayeeRegistry"));
const regFormats = {
  register: { intent: "Register your payout wallet", fields: [addr("payoutWallet", "Payout wallet")], required: ["payoutWallet"] },
  rotate: { intent: "Change your payout wallet", fields: [addr("newWallet", "New payout wallet"),
    { path: "signature", label: "Approval signed by current wallet", format: "raw" }], required: ["newWallet"], excluded: [] },
  requestRecovery: { intent: "Start 72h payout-wallet recovery", fields: [addr("payee", "Payee"), addr("newWallet", "New payout wallet (after 72h unless vetoed)")], required: ["payee", "newWallet"] },
  vetoRecovery: { intent: "Veto payout-wallet recovery", fields: [addr("payee", "Payee")], required: ["payee"] },
  finalizeRecovery: { intent: "Finish payout-wallet recovery", fields: [addr("payee", "Payee")], required: ["payee"] },
};
function formats(abi, spec) {
  const out = {};
  for (const [name, f] of Object.entries(spec)) {
    const fn = abi.find((x) => x.name === name);
    if (!fn) throw new Error(`no ${name} in ABI`);
    out[sig(fn)] = f;
  }
  return out;
}
const deployments = (address) => [{ chainId: CHAIN, address }];
const tokenConst = { token: TOKEN, tokenSymbol: "tUSD8", tokenDecimals: 6 };
const put = (f, o) => writeFileSync(new URL(f, here), JSON.stringify(o, null, 2) + "\n");

put("SpritePayRouter.json", { $schema: SCHEMA,
  context: { $id: "Lanner SpritePayRouter", contract: { deployments: deployments(ROUTER), abi: routerAbi } },
  metadata: { owner, info, constants: tokenConst },
  display: { formats: formats(routerAbi, routerFormats) } });
put("PayeeRegistry.json", { $schema: SCHEMA,
  context: { $id: "Lanner PayeeRegistry", contract: { deployments: deployments(REGISTRY), abi: regAbi } },
  metadata: { owner, info },
  display: { formats: formats(regAbi, regFormats) } });
put("PayeeRegistry-rotate-eip712.json", { $schema: SCHEMA,
  context: { $id: "Lanner PayeeRegistry rotation approval", eip712: {
    deployments: deployments(REGISTRY),
    domain: { name: "PayeeRegistry", version: "1", chainId: CHAIN, verifyingContract: REGISTRY },
    schemas: [{ primaryType: "Rotate", types: {
      EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
      Rotate: [{ name: "payee", type: "address" }, { name: "newWallet", type: "address" }, { name: "nonce", type: "uint256" }] } }] } },
  metadata: { owner, info },
  display: { formats: { Rotate: { intent: "Move payouts from this wallet to a new wallet", fields: [
    addr("payee", "Payee whose payouts move"),
    addr("newWallet", "Move payouts to"),
    { path: "nonce", label: "Rotation number", format: "raw" } ], required: ["payee", "newWallet"] } } } });
