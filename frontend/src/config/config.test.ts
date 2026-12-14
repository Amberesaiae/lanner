import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULTS, parseConfig, explorerTx } from './index';

const A = '0x' + '1'.repeat(40);
const chainEnv = { VITE_DATA_SOURCE: 'chain', VITE_RPC_URL: 'http://rpc', VITE_TOKEN_ADDRESS: A, VITE_ROUTER_ADDRESS: A, VITE_PAYEE_REGISTRY_ADDRESS: A };
const issues = (env: Record<string, string>) => { try { parseConfig(env); return []; } catch (e) { return (e as ConfigError).issues; } };

describe('parseConfig', () => {
  it('needs nothing in demo mode', () => {
    const c = parseConfig({});
    expect(c).toMatchObject({ source: 'demo', scenario: 'busy', network: { chainId: DEFAULTS.network.chainId, name: DEFAULTS.network.name } });
    expect(c.defaults).toMatchObject({ perInvoice: '500', perDay: '2000', limitDays: 30, allowanceDays: 7 });
    expect(c.rules.recentChangeMs).toBe(72 * 3_600_000);
  });
  it('reads every override', () => {
    const c = parseConfig({ VITE_CHAIN_ID: '7', VITE_CHAIN_NAME: 'X', VITE_DEMO_SCENARIO: 'busy', VITE_DEFAULT_LIMIT_PER_INVOICE: '10', VITE_DEFAULT_LIMIT_PER_DAY: '20', VITE_RECENT_CHANGE_HOURS: '1', VITE_POLL_SECONDS: '0', VITE_EXPLORER_URL: 'https://e.io/', VITE_TOKEN_DECIMALS: '8' });
    expect(c).toMatchObject({ scenario: 'busy', pollMs: 0, network: { chainId: 7, name: 'X', explorerUrl: 'https://e.io' }, demoToken: { decimals: 8 } });
    expect(c.rules.recentChangeMs).toBe(3_600_000);
  });
  it('defaults chain mode to the deployed Aevum contracts (hybrid entry)', () => {
    const c = parseConfig({ VITE_DATA_SOURCE: 'chain' });
    expect(c.network.rpcUrl).toBe('https://rpc-test.qday.info');
    expect(c.contracts.router).toBe('0x5CD6c7332Ef056675b4de053eA419bC9311dC15d');
    expect(c.contracts.token).toBe('0x456569838f1d43009A91ebA4263147Afd7233483');
    expect(parseConfig(chainEnv).source).toBe('chain');
  });
  it('rejects malformed values instead of guessing', () => {
    expect(issues({ VITE_DATA_SOURCE: 'cloud' })[0]).toMatch(/demo.*chain/);
    expect(issues({ VITE_DEMO_SCENARIO: 'wild' })[0]).toMatch(/one of/);
    expect(issues({ ...chainEnv, VITE_ROUTER_ADDRESS: 'nope' })[0]).toMatch(/0x/);
    expect(issues({ VITE_DEFAULT_LIMIT_PER_INVOICE: '-1' })[0]).toMatch(/positive/);
    expect(issues({ VITE_DEFAULT_LIMIT_PER_INVOICE: '900', VITE_DEFAULT_LIMIT_PER_DAY: '100' })[0]).toMatch(/at least/);
    expect(issues({ VITE_CHAIN_ID: 'abc' })[0]).toMatch(/number/);
    expect(issues({ VITE_EXPLORER_URL: 'ftp://x' })[0]).toMatch(/http/);
  });
  it('reports every problem at once', () => expect(issues({ VITE_DATA_SOURCE: 'chain', VITE_CHAIN_ID: 'x', VITE_ROUTER_ADDRESS: 'nope' }).length).toBeGreaterThan(1));
  it('builds explorer links only when an explorer is configured', () => {
    expect(explorerTx(parseConfig({}), '0xabc')).toBeNull();
    expect(explorerTx(parseConfig({ VITE_EXPLORER_URL: 'https://e.io' }), '0xabc')).toBe('https://e.io/tx/0xabc');
  });
});
