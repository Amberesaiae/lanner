// End-to-end smoke test of the REAL path: the built app in chain mode, a local EVM running the
// compiled contracts, and a scripted EIP-1193 wallet standing in for MetaMask.
//   npm run smoke:chain       (needs Playwright + Chromium; see README)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, getAddress, http, parseUnits } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { compileContracts } from './compile.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const RPC_PORT = 8597, APP_PORT = 5197;
const RPC = `http://127.0.0.1:${RPC_PORT}`, APP = `http://127.0.0.1:${APP_PORT}`;
const shots = process.env.SHOTS_DIR;
const kids = [];
// Children run in their own process group so `npx` can't leave a stale node or dev server behind.
const start = (cmd, args, opts) => { const c = spawn(cmd, args, { ...opts, detached: true, stdio: 'ignore' }); kids.push(c); return c; };
const stopAll = () => kids.forEach((k) => { try { process.kill(-k.pid, 'SIGTERM'); } catch { /* already gone */ } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = async (msg) => { console.error('FAIL', msg); stopAll(); process.exit(1); };
const ok = (m) => console.log('ok  ', m);

const chain = defineChain({ id: 31337, name: 'Local chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC), pollingInterval: 50 });

async function waitFor(url, init) { for (let i = 0; i < 120; i++) { try { await fetch(url, init); return; } catch { await sleep(500); } } throw new Error('timeout ' + url); }

// 1. a local EVM (refuse to run if something already owns the ports: it would be stale)
for (const url of [RPC, APP]) { try { await fetch(url); console.error('FAIL port already in use:', url); process.exit(1); } catch { /* free */ } }
start('npx', ['hardhat', '--config', 'hardhat.config.cjs', 'node', '--port', String(RPC_PORT)], { cwd: path.join(root, 'tests/chain') });
await waitFor(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
const setBalance = (a) => pub.request({ method: 'hardhat_setBalance', params: [a, '0x56BC75E2D63100000'] });

// 2. deploy the real contracts, fund two people
const deployer = privateKeyToAccount(generatePrivateKey()); await setBalance(deployer.address);
const dw = createWalletClient({ account: deployer, chain, transport: http(RPC) });
const art = compileContracts();
const dep = async (a, args = []) => (await pub.waitForTransactionReceipt({ hash: await dw.deployContract({ abi: a.abi, bytecode: a.bytecode, args }) })).contractAddress;
const token = await dep(art.MockERC20), registry = await dep(art.PayeeRegistry), router = await dep(art.SpritePayRouter, [token, registry]), identity = await dep(art.IdentityRegistry);
const people = { owner: privateKeyToAccount(generatePrivateKey()), payee: privateKeyToAccount(generatePrivateKey()) };
for (const p of Object.values(people)) await setBalance(p.address);
await pub.waitForTransactionReceipt({ hash: await dw.writeContract({ address: token, abi: art.MockERC20.abi, functionName: 'mint', args: [people.owner.address, parseUnits('50000', 6)] }) });
ok('deployed contracts and funded the owner');

// 3. the built app in chain mode
start('npx', ['vite', '--port', String(APP_PORT), '--host', '127.0.0.1', '--strictPort'], { cwd: root, env: { ...process.env,
  VITE_DATA_SOURCE: 'chain', VITE_RPC_URL: RPC, VITE_CHAIN_ID: '31337', VITE_CHAIN_NAME: 'Local chain', VITE_NATIVE_SYMBOL: 'ETH', VITE_POLL_SECONDS: '2',
  VITE_TOKEN_ADDRESS: token, VITE_ROUTER_ADDRESS: router, VITE_PAYEE_REGISTRY_ADDRESS: registry, VITE_IDENTITY_REGISTRY_ADDRESS: identity, VITE_AGENT_MODE: 'browser', VITE_WALLET_UI: process.env.SMOKE_WALLET_UI ?? 'injected' } });
await waitFor(APP);

// 4. a scripted wallet
let current = people.owner;
const wallets = new Map();
const wc = (acct) => wallets.get(acct.address) ?? wallets.set(acct.address, createWalletClient({ account: acct, chain, transport: http(RPC) })).get(acct.address);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error' && !/fonts|Failed to load resource|favicon/.test(m.text())) errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
await page.exposeFunction('__eth', async (method, params) => {
  switch (method) {
    case 'eth_requestAccounts': case 'eth_accounts': return [current.address];
    case 'eth_chainId': return '0x7a69';
    case 'wallet_switchEthereumChain': return null;
    case 'eth_sendTransaction': {
      const t = params[0];
      return wc(current).sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined });
    }
    case 'eth_signTypedData_v4': {
      const d = JSON.parse(params[1]); delete d.types.EIP712Domain;
      return current.signTypedData({ domain: d.domain, types: d.types, primaryType: d.primaryType, message: d.message });
    }
    default: return pub.request({ method, params });
  }
});
await page.addInitScript(() => {
  const l = {};
  window.ethereum = { request: ({ method, params }) => window.__eth(method, params), on: (e, f) => { (l[e] ??= []).push(f); }, removeListener() {}, emit: (e, ...a) => (l[e] ?? []).forEach((f) => f(...a)) };
  // Announce it the way real wallets do (EIP-6963), so wallet pickers list it by name.
  const info = { uuid: '7f1c2a4e-0000-4000-8000-000000000001', name: 'Test Wallet', rdns: 'dev.spritepay.testwallet', icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 1 1%22%3E%3Crect width=%221%22 height=%221%22 fill=%22%2391FF2C%22/%3E%3C/svg%3E' };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider: window.ethereum }) }));
  window.addEventListener('eip6963:requestProvider', announce); announce();
});
const shot = (n) => shots && page.screenshot({ path: path.join(shots, `chain-${n}.png`) });
// With ConnectKit, a person picks their wallet whenever the picker shows (new page, new person).
const pick = async () => {
  if (process.env.SMOKE_WALLET_UI !== 'connectkit') return;
  const btn = page.locator('button:has-text("Test Wallet")');
  try { await btn.waitFor({ timeout: 2500 }); await btn.click(); } catch { /* already connected: no picker */ }
};
const switchTo = async (who) => { current = people[who]; await page.evaluate((a) => window.ethereum.emit('accountsChanged', [a]), current.address); };

try {
  // business: connect, set up, authorise (approve + setIntent are two real transactions)
  await page.goto(APP + '/welcome'); await page.waitForSelector('text=Create account');
  await page.click('text=Create account'); await page.click('.sheet >> text=Connect wallet');
  if (process.env.SMOKE_WALLET_UI === 'connectkit') {
    // ConnectKit's picker opens; choose the browser's injected wallet
    await page.waitForSelector('text=/Test Wallet/', { timeout: 20000 });
    await shot('0-connectkit');
    await page.click('button:has-text("Test Wallet")');
    ok('ConnectKit picker opened and connected the injected wallet');
  }
  await page.waitForURL('**/setup');
  await page.fill('#biz', 'Chain Co'); await page.click('.btn:has-text("Continue")');
  // the agent's key was made by this browser; the field is prefilled with its address
  const agentAddr = getAddress(await page.inputValue('#agent'));
  await page.click('.btn:has-text("Continue")');
  await page.click('text=Review and sign limits'); await page.waitForSelector('.sheet');
  await shot('1-limits');
  await page.click('.sheet .btn:has-text("Sign limits")');
  await page.waitForURL('**/home', { timeout: 30000 }); await page.waitForSelector('text=Chain Co');
  const intent = await pub.readContract({ address: router, abi: art.SpritePayRouter.abi, functionName: 'intentOf', args: [people.owner.address] });
  if (!intent[4] || getAddress(intent[0]) !== getAddress(agentAddr)) await die('intent not set on-chain');
  ok('onboarded: allowance + intent are on-chain');
  // the owner sent the browser agent its gas, then the agent registered its identity with its own key
  for (let i = 0; i < 60 && (await pub.readContract({ address: identity, abi: art.IdentityRegistry.abi, functionName: 'agentIdOf', args: [agentAddr] })) === 0n; i++) await sleep(250);
  const agentId = await pub.readContract({ address: identity, abi: art.IdentityRegistry.abi, functionName: 'agentIdOf', args: [agentAddr] });
  const agentGas = await pub.getBalance({ address: agentAddr });
  if (agentId === 0n) await die('agent identity not registered');
  if (agentGas === 0n) await die('agent has no gas');
  ok(`agent funded (${Number(agentGas) / 1e18} ETH) and registered as identity #${agentId} with its own key`);
  if (process.env.SMOKE_WALLET_UI === 'connectkit') {
    // A returning owner: reload, then sign a transaction. The last wallet must be restored without the picker.
    await page.goto(APP + '/agent'); await page.waitForSelector('.btn:has-text("Pause")', { timeout: 20000 });
    await page.click('.btn:has-text("Pause")');
    if (await page.locator('button:has-text("Test Wallet")').isVisible().catch(() => false)) await die('wallet picker reopened for a returning owner');
    for (let i = 0; i < 60 && !(await pub.readContract({ address: router, abi: art.SpritePayRouter.abi, functionName: 'isPaused', args: [people.owner.address] })); i++) await sleep(250);
    if (!(await pub.readContract({ address: router, abi: art.SpritePayRouter.abi, functionName: 'isPaused', args: [people.owner.address] }))) await die('pause after reload did not reach the chain');
    ok('after a reload the owner signed again with no wallet picker (session restored)');
    if (errs.length) await die('console errors: ' + JSON.stringify(errs));
    console.log('CONNECTKIT SMOKE PASSED');
    await browser.close(); stopAll(); process.exit(0);
  }
  await shot('2-home');

  // business: ask a payee for an invoice (their account address is required on a real chain)
  await page.click('.qa:has-text("Request")');
  await page.fill('#rq-payee', 'Real Payee'); await page.fill('#rq-amt', '250'); await page.fill('#rq-memo', 'Logo work'); await page.fill('#rq-addr', people.payee.address);
  await page.click('.sheet .btn:has-text("Create request link")'); await page.waitForSelector('.sheet', { state: 'detached' });
  await page.goto(APP + '/invoices'); await page.waitForSelector('text=Waiting on payee');
  await page.click('button.hrow:has-text("Real Payee")'); await page.waitForSelector('text=Copy link');
  const link = await page.evaluate(() => document.querySelector('.sheet .card').textContent);
  ok('invoice request created, link built');

  // payee: another wallet opens the link and registers a payout wallet (a real registry transaction)
  await switchTo('payee');
  await page.goto(link); await page.waitForSelector('.foot .btn:has-text("Connect wallet")');
  await shot('3-invite');
  await page.click('.foot .btn:has-text("Connect wallet")'); await pick(); await page.waitForSelector('.btn:has-text("Sign my wallet")');
  await page.click('.btn:has-text("Sign my wallet")'); await page.waitForURL('**/status**', { timeout: 30000 });
  const reg = await pub.readContract({ address: registry, abi: art.PayeeRegistry.abi, functionName: 'payoutWalletOf', args: [people.payee.address] });
  if (getAddress(reg) !== getAddress(people.payee.address)) await die('payout wallet not registered');
  ok('payee registered their payout wallet on-chain');
  await shot('4-tracker');

  // business: the agent can't act from here, so a person approves; the contract pays the REGISTERED wallet
  await switchTo('owner');
  await page.goto(APP + '/invoices'); await page.waitForSelector('a.hrow:has-text("Real Payee")', { timeout: 20000 });
  await page.click('a.hrow:has-text("Real Payee")'); await page.waitForSelector('text=First payment to');
  await shot('5-review');
  await page.click('.foot .btn:has-text("Approve and pay")'); await page.waitForSelector('.sheet .btn:has-text("Pay now")');
  await page.waitForSelector('.sheet >> text=Checked on the chain', { timeout: 20000 });
  ok('pre-flight: the dry run names the registered wallet before anything is signed');
  await shot('5b-preflight');
  await page.click('.sheet .btn:has-text("Pay now")'); await page.waitForURL('**/receipt/0x**', { timeout: 30000 });
  await page.waitForSelector('text=Paid to');
  const bal = await pub.readContract({ address: token, abi: art.MockERC20.abi, functionName: 'balanceOf', args: [people.payee.address] });
  if (bal !== parseUnits('250', 6)) await die(`payee balance is ${bal}, expected 250`);
  ok('paid 250 to the registered wallet; receipt page reads it back from the chain');
  await shot('6-receipt');
  const hash = page.url().split('/receipt/')[1];

  // a second invoice from the same, now-known payee is routine: the browser agent pays it on its own
  await page.goto(APP + '/home'); await page.click('.qa:has-text("Request")');
  await page.fill('#rq-payee', 'Real Payee'); await page.fill('#rq-amt', '100'); await page.fill('#rq-memo', 'Second round'); await page.fill('#rq-addr', people.payee.address);
  await page.click('.sheet .btn:has-text("Create request link")'); await page.waitForSelector('.sheet', { state: 'detached' });
  let bal2 = 0n;
  for (let i = 0; i < 80 && bal2 !== parseUnits('350', 6); i++) { await sleep(250); bal2 = await pub.readContract({ address: token, abi: art.MockERC20.abi, functionName: 'balanceOf', args: [people.payee.address] }); }
  if (bal2 !== parseUnits('350', 6)) await die(`agent did not pay: payee balance ${bal2}`);
  const paidLogs = await pub.getContractEvents({ address: router, abi: art.SpritePayRouter.abi, eventName: 'Paid', fromBlock: 0n });
  const last = paidLogs.at(-1);
  if (getAddress(last.args.paidBy) !== agentAddr) await die('second payment was not sent by the agent');
  await page.goto(APP + '/invoices'); await page.click('[role=tab]:has-text("Paid"), button:has-text("Paid")'); await page.waitForSelector('.hrow:has-text("agent")', { timeout: 20000 });
  ok('routine invoice paid by the agent itself (its key, its gas), to the registered wallet');
  await shot('7-agent-paid');

  // the public receipt works for someone who isn't signed in at all
  const anon = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await anon.goto(`${APP}/receipt/${hash}`); await anon.waitForSelector('text=Paid to', { timeout: 20000 });
  ok('public receipt renders with no login and no app data');
  if (errs.length) await die('console errors: ' + JSON.stringify(errs));
  console.log('CHAIN SMOKE PASSED');
} catch (e) {
  await shot('fail'); await die(e.message.split('\n')[0]);
}
await browser.close();
stopAll();
process.exit(0);
