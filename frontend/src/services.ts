import { LocalRepository } from './adapters/repo/local';
import { SCENARIO_IDS, type AppConfig, type ScenarioId } from './config';
import type { TokenInfo } from './domain/types';
import type { ChainPort } from './ports/chain';
import type { Repository } from './ports/repository';
import type { ComponentType, ReactNode } from 'react';

export interface DemoControls {
  scenario: ScenarioId;
  scenarios: { id: ScenarioId; label: string; description: string }[];
  /** Replace the simulated chain and the app data with a scenario's seed. */
  switchScenario(id: ScenarioId): Promise<void>;
  /** Fast-forward simulated chain time (e.g. past the 72-hour recovery). */
  advance(ms: number): Promise<void>;
}

export interface Services {
  config: AppConfig;
  chain: ChainPort;
  /** A port that acts as the owner's agent. Null when the agent runs elsewhere (agentMode = external). */
  agent: ChainPort | null;
  /** Chain mode with a browser agent: the agent pays its own gas. Null in the demo, where gas is free. */
  agentGas: { min: bigint; topUp: bigint } | null;
  /** Chain mode with a browser agent: forget this browser's agent key and make a new one. */
  resetAgentKey: (() => void) | null;
  repo: Repository;
  demo: DemoControls | null;
  /** Providers a wallet UI needs around the app (ConnectKit in chain mode). */
  Shell?: ComponentType<{ children: ReactNode }>;
}

interface Env { storage?: Storage; search?: string }

/** Wires the app to either the simulated world or the real chain, from config alone. */
export async function createServices(config: AppConfig, env: Env = {}): Promise<Services> {
  return config.source === 'chain' ? createChain(config) : createDemo(config, env);
}

async function createChain(config: AppConfig): Promise<Services> {
  // Loaded on demand: a chain deployment never ships the simulated ledger or the seeds.
  const [{ createPublicClient, http, parseEther }, { ViemChain }, { InjectedWallet, LocalKeyWallet, toViemChain }, { generatePrivateKey }] = await Promise.all([
    import('viem'), import('./adapters/chain/viem'), import('./adapters/chain/wallets'), import('viem/accounts'),
  ]);
  const { token, router, payeeRegistry, identityRegistry } = config.contracts;
  const publicClient = createPublicClient({ chain: toViemChain(config.network), transport: http(config.network.rpcUrl) });
  const addresses = { token: token!, router: router!, payeeRegistry: payeeRegistry!, identityRegistry };
  let wallet: import('./adapters/chain/wallets').WalletAccess = new InjectedWallet(config.network);
  let Shell: Services['Shell'];
  if (config.walletUi === 'connectkit') {
    const ck = await import('./adapters/chain/connectkit');
    const made = ck.createConnectKit(config.network, { walletConnectProjectId: config.walletConnectProjectId ?? undefined, appUrl: typeof location === 'undefined' ? undefined : location.origin });
    wallet = made.wallet; Shell = made.Shell;
  }
  const chain = await ViemChain.create({ network: config.network, publicClient, wallet, deployBlock: config.deployBlock, addresses });
  const repo = config.dataStore === 'remote'
    ? new (await import('./adapters/repo/remote')).RemoteRepository('/api', config.network.chainId)
    : new LocalRepository(`${config.storageKey}.snapshot`, localStorage, true);
  if (config.agentMode !== 'browser') return { config, chain, agent: null, agentGas: null, resetAgentKey: null, repo, demo: null, Shell };

  // The agent's own key, made and kept by this browser. It can only do what the owner's signed intent
  // allows (pay registered wallets, inside the caps, until expiry), and the owner can pause or revoke it
  // on-chain at any time. Testnet use: it lives in localStorage.
  const keyName = `${config.storageKey}.agentKey`;
  let key = localStorage.getItem(keyName) as `0x${string}` | null;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) { key = generatePrivateKey(); localStorage.setItem(keyName, key); }
  const agent = await ViemChain.create({
    network: config.network, publicClient, deployBlock: config.deployBlock, addresses,
    wallet: new LocalKeyWallet(key, config.network, config.network.rpcUrl!),
  });
  await agent.connect();
  return {
    config, chain, agent, repo, demo: null,
    agentGas: { min: parseEther(config.agentGas.min), topUp: parseEther(config.agentGas.topUp) },
    resetAgentKey: () => localStorage.removeItem(keyName),
    Shell,
  };
}

async function createDemo(config: AppConfig, env: Env): Promise<Services> {
  // Loaded on demand: a demo deployment never ships the viem adapter.
  const [{ DemoChain, deriveAddress }, { SimulatedLedger }, { SCENARIOS, SCENARIO_LIST }] = await Promise.all([
    import('./adapters/chain/demo'), import('./adapters/chain/ledger'), import('./seeds/scenarios'),
  ]);
  const storage = env.storage ?? localStorage;
  const search = env.search ?? (typeof location === 'undefined' ? '' : location.search);
  const K = { ledger: `${config.storageKey}.ledger`, scenario: `${config.storageKey}.scenario`, snapshot: `${config.storageKey}.snapshot` };
  const token: TokenInfo = { address: deriveAddress('token'), ...config.demoToken };
  const repo = new LocalRepository(K.snapshot, storage);
  const ctx = () => ({
    now: Date.now(), token, network: config.network,
    limits: {
      perInvoice: BigInt(Math.round(Number(config.defaults.perInvoice) * 10 ** token.decimals)),
      perDay: BigInt(Math.round(Number(config.defaults.perDay) * 10 ** token.decimals)),
      limitDays: config.defaults.limitDays, allowanceDays: config.defaults.allowanceDays,
    },
  });

  const asked = new URLSearchParams(search).get('scenario') as ScenarioId | null;
  const wanted: ScenarioId = asked && SCENARIO_IDS.includes(asked) ? asked : ((storage.getItem(K.scenario) as ScenarioId | null) ?? config.scenario);
  const stored = storage.getItem(K.ledger);
  const needsSeed = !stored || (asked && SCENARIO_IDS.includes(asked) && asked !== storage.getItem(K.scenario));

  let scenario = wanted;
  let ledger: InstanceType<typeof SimulatedLedger>;
  if (needsSeed) {
    const seed = SCENARIOS[wanted].build(ctx());
    ledger = seed.ledger;
    await repo.save(seed.snapshot);
    storage.setItem(K.scenario, wanted);
    storage.setItem(K.ledger, ledger.serialize());
  } else {
    try {
      ledger = SimulatedLedger.restore(stored!);
    } catch {
      const seed = SCENARIOS[wanted].build(ctx());
      ledger = seed.ledger;
      await repo.save(seed.snapshot);
      storage.setItem(K.ledger, ledger.serialize());
    }
  }

  /* persist the simulated chain, and follow other tabs without echoing their writes back */
  let last = storage.getItem(K.ledger);
  let applying = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  ledger.onChange(() => {
    if (applying) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const json = ledger.serialize();
      if (json !== last) { last = json; try { storage.setItem(K.ledger, json); } catch { /* quota/private mode */ } }
    }, 30);
  });
  if (typeof window !== 'undefined' && storage === window.localStorage) {
    window.addEventListener('storage', (e) => {
      if (e.key !== K.ledger || !e.newValue || e.newValue === last) return;
      last = e.newValue; applying = true;
      try { ledger.replaceWith(SimulatedLedger.restore(e.newValue)); } finally { applying = false; }
    });
  }

  const chain = new DemoChain({ ledger, network: config.network, token, latencyMs: config.demoLatencyMs });
  const agent = chain.actAs(deriveAddress('agent'));
  const demo: DemoControls = {
    get scenario() { return scenario; },
    scenarios: SCENARIO_LIST.map(({ id, label, description }) => ({ id, label, description })),
    async switchScenario(id) {
      const seed = SCENARIOS[id].build(ctx());
      scenario = id;
      await repo.save(seed.snapshot);
      storage.setItem(K.scenario, id);
      last = seed.ledger.serialize();
      storage.setItem(K.ledger, last);
      applying = true;
      try { ledger.replaceWith(seed.ledger); } finally { applying = false; }
    },
    async advance(ms) { ledger.advance(ms); },
  };
  return { config, chain, agent, agentGas: null, resetAgentKey: null, repo, demo };
}

