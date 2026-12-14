import type { Address, Network } from '../domain/types';

export const SCENARIO_IDS = ['fresh', 'onboarded', 'busy', 'quiet', 'attention'] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

export type DataSource = 'demo' | 'chain';

export interface AppConfig {
  source: DataSource;
  /** Demo only: which seed to start from. Switchable at runtime. */
  scenario: ScenarioId;
  network: Network;
  /** Required when source = chain. */
  contracts: { token?: Address; router?: Address; payeeRegistry?: Address; identityRegistry?: Address };
  /** First block to scan for registry events. */
  deployBlock: bigint;
  /** Display-unit defaults used to prefill forms. */
  defaults: { perInvoice: string; perDay: string; limitDays: number; allowanceDays: number };
  rules: {
    /** A wallet rotation younger than this makes the agent hand the payment to a person. */
    recentChangeMs: number;
  };
  /**
   * Chain mode: who holds the agent's key. "browser" = a testnet key this browser generates and keeps,
   * so the agent really pays on its own; "external" = the owner enters an agent wallet run elsewhere.
   */
  agentMode: 'browser' | 'external' | 'server';
  /** Chain mode: the agent's gas, in native units. Below `min` it stops and asks for a top-up of `topUp`. */
  agentGas: { min: string; topUp: string };
  /** Chain mode: ConnectKit's wallet picker, or the bare injected wallet (window.ethereum). */
  walletUi: 'connectkit' | 'injected';
  /** Optional: enables WalletConnect (mobile wallets) in the ConnectKit picker. */
  walletConnectProjectId: string | null;
  /** Chain mode: where the business's data lives. "local" = this browser; "remote" = the Lanner backend (/api). */
  dataStore: 'local' | 'remote';
  /** Optional endpoint that reads pasted emails with a model. Rules-only when unset. */
  intakeApi: string | null;
  /** Chain polling interval. 0 disables polling. */
  pollMs: number;
  /** Demo only: simulated network latency. */
  demoLatencyMs: number;
  /** Demo only. In chain mode symbol and decimals are read from the token contract. */
  demoToken: { symbol: string; decimals: number };
  storageKey: string;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

/** The one place defaults live. Everything is overridable through VITE_* variables (see .env.example). */
export const DEFAULTS = {
  network: { chainId: 44005, name: 'Aevum Testnet', nativeSymbol: 'tQDAY' },
  limits: { perInvoice: '500', perDay: '2000', limitDays: 30, allowanceDays: 7 },
  recentChangeHours: 72,
  pollSeconds: 15,
  agentGas: { min: '0.002', topUp: '0.02' },
  demoLatencyMs: 650,
  demoToken: { symbol: 'tUSD8', decimals: 6 },
} as const;

/** Deployed Aevum Testnet contracts (deployments/44005.json) — single source for config defaults + Contracts screen. */
export const AEVUM_DEPLOYED = {
  chainId: 44005,
  rpcUrl: 'https://rpc-test.qday.info',
  explorerUrl: 'https://explorer-test.qday.info',
  deployBlock: 5374957,
  token: '0x456569838f1d43009A91ebA4263147Afd7233483' as Address,
  router: '0x5CD6c7332Ef056675b4de053eA419bC9311dC15d' as Address,
  payeeRegistry: '0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed' as Address,
  identityRegistry: '0xC3c723dD4873A60f52c33C4179dD9906097D95a8' as Address,
} as const;

type Env = Record<string, string | undefined>;
const isAddress = (v: string): v is Address => /^0x[0-9a-fA-F]{40}$/.test(v);

export function parseConfig(env: Env): AppConfig {
  const issues: string[] = [];
  const get = (k: string) => (env[k] ?? '').trim() || undefined;

  const source = (get('VITE_DATA_SOURCE') ?? 'demo') as DataSource;
  if (source !== 'demo' && source !== 'chain') issues.push(`VITE_DATA_SOURCE must be "demo" or "chain" (got "${source}")`);

  const scenario = (get('VITE_DEMO_SCENARIO') ?? 'busy') as ScenarioId;
  if (!SCENARIO_IDS.includes(scenario)) issues.push(`VITE_DEMO_SCENARIO must be one of ${SCENARIO_IDS.join(', ')} (got "${scenario}")`);

  const num = (k: string, d: number, min = 0): number => {
    const raw = get(k);
    if (raw === undefined) return d;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min) {
      issues.push(`${k} must be a number ≥ ${min} (got "${raw}")`);
      return d;
    }
    return n;
  };
  const amount = (k: string, d: string): string => {
    const raw = get(k);
    if (raw === undefined) return d;
    if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) <= 0) {
      issues.push(`${k} must be a positive number (got "${raw}")`);
      return d;
    }
    return raw;
  };
  const addr = (k: string, required: boolean): Address | undefined => {
    const raw = get(k);
    if (raw === undefined) {
      if (required) issues.push(`${k} is required when VITE_DATA_SOURCE=chain`);
      return undefined;
    }
    if (!isAddress(raw)) {
      issues.push(`${k} must be a 0x… address (got "${raw}")`);
      return undefined;
    }
    return raw;
  };

  const agentMode = (get('VITE_AGENT_MODE') ?? 'browser') as AppConfig['agentMode'];
  if (!['browser', 'external', 'server'].includes(agentMode)) issues.push(`VITE_AGENT_MODE must be "browser", "external" or "server" (got "${agentMode}")`);
  const gasMin = amount('VITE_AGENT_GAS_MIN', DEFAULTS.agentGas.min);
  const gasTopUp = amount('VITE_AGENT_GAS_TOPUP', DEFAULTS.agentGas.topUp);
  if (Number(gasTopUp) < Number(gasMin)) issues.push('VITE_AGENT_GAS_TOPUP must be at least VITE_AGENT_GAS_MIN');

  const walletUi = (get('VITE_WALLET_UI') ?? 'injected') as AppConfig['walletUi'];
  if (walletUi !== 'connectkit' && walletUi !== 'injected') issues.push(`VITE_WALLET_UI must be "connectkit" or "injected" (got "${walletUi}")`);

  const chain = source === 'chain';
  // Hybrid entry: demo is the default live mode; the real-wallet path
  // switches to chain at runtime, so chain settings default to the
  // deployed Aevum Testnet contracts (deployments/44005.json).
  const rpcUrl = get('VITE_RPC_URL') ?? (chain ? AEVUM_DEPLOYED.rpcUrl : undefined);
  const explorerUrl = (get('VITE_EXPLORER_URL') ?? (chain ? AEVUM_DEPLOYED.explorerUrl : undefined))?.replace(/\/+$/, '');
  if (explorerUrl && !/^https?:\/\//.test(explorerUrl)) issues.push('VITE_EXPLORER_URL must start with http:// or https://');

  const chainId = num('VITE_CHAIN_ID', DEFAULTS.network.chainId, 1);
  const perInvoice = amount('VITE_DEFAULT_LIMIT_PER_INVOICE', DEFAULTS.limits.perInvoice);
  const perDay = amount('VITE_DEFAULT_LIMIT_PER_DAY', DEFAULTS.limits.perDay);
  if (Number(perDay) < Number(perInvoice)) issues.push('VITE_DEFAULT_LIMIT_PER_DAY must be at least VITE_DEFAULT_LIMIT_PER_INVOICE');

  const contracts = {
    token: addr('VITE_TOKEN_ADDRESS', false) ?? (chain ? AEVUM_DEPLOYED.token : undefined),
    router: addr('VITE_ROUTER_ADDRESS', false) ?? (chain ? AEVUM_DEPLOYED.router : undefined),
    payeeRegistry: addr('VITE_PAYEE_REGISTRY_ADDRESS', false) ?? (chain ? AEVUM_DEPLOYED.payeeRegistry : undefined),
    identityRegistry: addr('VITE_IDENTITY_REGISTRY_ADDRESS', false) ?? (chain ? AEVUM_DEPLOYED.identityRegistry : undefined),
  };

  if (issues.length) throw new ConfigError(issues);

  const name = get('VITE_CHAIN_NAME') ?? DEFAULTS.network.name;
  return {
    source,
    scenario,
    network: { chainId, name, rpcUrl, explorerUrl, nativeSymbol: get('VITE_NATIVE_SYMBOL') ?? DEFAULTS.network.nativeSymbol },
    contracts,
    deployBlock: BigInt(num('VITE_DEPLOY_BLOCK', chain ? AEVUM_DEPLOYED.deployBlock : 0)),
    defaults: {
      perInvoice,
      perDay,
      limitDays: num('VITE_DEFAULT_LIMIT_DAYS', DEFAULTS.limits.limitDays, 1),
      allowanceDays: num('VITE_ALLOWANCE_DAYS', DEFAULTS.limits.allowanceDays, 1),
    },
    rules: { recentChangeMs: num('VITE_RECENT_CHANGE_HOURS', DEFAULTS.recentChangeHours, 0) * 3_600_000 },
    agentMode,
    // Default on: the deployed Worker routes /api/intake (Groq/Gemini keys are server-side).
    // Set VITE_INTAKE_API=off for rules-only, or to another URL. Failure falls back to rules.
    intakeApi: get('VITE_INTAKE_API') === 'off' ? null : (get('VITE_INTAKE_API') ?? '/api/intake'),
    dataStore: get('VITE_DATA_STORE') === 'remote' ? 'remote' : 'local',
    walletUi,
    walletConnectProjectId: get('VITE_WALLETCONNECT_PROJECT_ID') ?? null,
    agentGas: { min: gasMin, topUp: gasTopUp },
    pollMs: num('VITE_POLL_SECONDS', DEFAULTS.pollSeconds, 0) * 1000,
    demoLatencyMs: num('VITE_DEMO_LATENCY_MS', DEFAULTS.demoLatencyMs, 0),
    demoToken: { symbol: get('VITE_TOKEN_SYMBOL') ?? DEFAULTS.demoToken.symbol, decimals: num('VITE_TOKEN_DECIMALS', DEFAULTS.demoToken.decimals, 0) },
    storageKey: get('VITE_STORAGE_KEY') ?? `lanner.${source}.${chainId}`,
  };
}

/**
 * Storage namespace moved from `spritepay.*` to `lanner.*` in the 2026-12-11 rebrand.
 * Migration note: browsers that already hold demo/live data under the old keys get it
 * copied forward once — the new key wins if it already exists, and the old keys are
 * left in place (harmless) so the rename never loses data.
 */
const LEGACY_STORAGE_PREFIX = 'spritepay.';
const STORAGE_SUFFIXES = ['snapshot', 'agentKey', 'ledger', 'scenario'] as const;
export function migrateLegacyStorageKey(storage: Storage, storageKey: string) {
  if (!storageKey.startsWith('lanner.')) return;
  const rest = storageKey.slice('lanner.'.length);
  for (const suffix of STORAGE_SUFFIXES) {
    const next = `${storageKey}.${suffix}`;
    const prev = `${LEGACY_STORAGE_PREFIX}${rest}.${suffix}`;
    try {
      if (storage.getItem(next) === null && storage.getItem(prev) !== null) storage.setItem(next, storage.getItem(prev)!);
    } catch { /* private mode or quota: the app keeps working in memory for this session */ }
  }
}

export const explorerTx = (c: AppConfig, hash: string) => (c.network.explorerUrl ? `${c.network.explorerUrl}/tx/${hash}` : null);
export const explorerAddress = (c: AppConfig, a: string) => (c.network.explorerUrl ? `${c.network.explorerUrl}/address/${a}` : null);
