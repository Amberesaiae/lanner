#!/usr/bin/env node
// Deploy SpritePay's contracts. Default target: Aevum Testnet with the real tUSD8.
//
//   DEPLOYER_PRIVATE_KEY=0x… npm run deploy              # Aevum Testnet
//   DEPLOYER_PRIVATE_KEY=0x… npm run deploy -- --local   # a local node with a mock token
//   add --write-env to write frontend/.env.local with the new addresses
//
// Use a throwaway testnet-only key. It never leaves your machine; nothing here logs it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploy, envLines, verifyCommands } from './deploy-lib.mjs';
import { NETWORKS } from './networks.mjs';

const args = new Set(process.argv.slice(2));
const preset = args.has('--local') ? NETWORKS.local : NETWORKS.aevum;
const n = {
  ...preset,
  rpcUrl: process.env.RPC_URL ?? preset.rpcUrl,
  chainId: Number(process.env.CHAIN_ID ?? preset.chainId),
  explorerUrl: process.env.EXPLORER_URL ?? preset.explorerUrl,
  verifierUrl: process.env.VERIFIER_URL ?? preset.verifierUrl,
};
const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error('Set DEPLOYER_PRIVATE_KEY to a 0x-prefixed 32-byte key (a testnet-only wallet).');
  process.exit(1);
}

try {
  const d = await deploy({
    rpcUrl: n.rpcUrl, chainId: n.chainId, name: n.name, nativeSymbol: n.nativeSymbol, privateKey: key,
    token: process.env.TOKEN_ADDRESS ?? (preset.token || undefined), deployMockToken: args.has('--local') && !process.env.TOKEN_ADDRESS,
    log: (s) => console.log('·', s),
  });
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const out = path.join(root, 'deployments', `${d.chainId}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ ...d, network: { name: n.name, nativeSymbol: n.nativeSymbol, rpcUrl: n.rpcUrl, explorerUrl: n.explorerUrl, verifierUrl: n.verifierUrl }, deployedAt: new Date().toISOString() }, null, 2) + '\n');
  console.log(`\nWrote ${path.relative(root, out)}`);
  const env = envLines(d, n).join('\n');
  console.log(`\nFrontend env:\n${env}`);
  if (args.has('--write-env')) {
    fs.writeFileSync(path.join(root, 'frontend', '.env.local'), env + '\n');
    console.log('\nWrote frontend/.env.local');
  }
  const v = verifyCommands(d, n);
  if (v.length) console.log(`\nVerify on the explorer (run from contracts/):\n${v.join('\n')}`);
  if (n.explorerUrl) console.log(`\nExplorer:\n${Object.entries(d.contracts).map(([k, a]) => `${k}: ${n.explorerUrl}/address/${a}`).join('\n')}`);
} catch (e) {
  console.error(`\nDeploy failed: ${e.shortMessage ?? e.message}`);
  process.exit(1);
}
