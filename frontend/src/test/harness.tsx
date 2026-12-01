import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Routing } from './../App';
import { parseConfig, type ScenarioId } from '../config';
import { createServices, type Services } from '../services';
import { AppProvider, useApp, type App } from '../state/app';
import { Device } from '../ui/shell';

export class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

/** Services over the simulated chain: no latency, an isolated store, any scenario. */
export const makeServices = (scenario: ScenarioId, env: Record<string, string> = {}): Promise<Services> =>
  createServices(parseConfig({ VITE_DEMO_LATENCY_MS: '0', VITE_POLL_SECONDS: '0', VITE_DEMO_SCENARIO: scenario, ...env }), { storage: new MemStorage(), search: '' });

/** The whole app, with a handle on its live state and actions (`api.current`). */
export async function mount(scenario: ScenarioId, route = '/', o: { env?: Record<string, string>; prepare?: (s: Services) => Promise<void> } = {}) {
  const services = await makeServices(scenario, o.env);
  await o.prepare?.(services);
  const api: { current: App | null } = { current: null };
  const Capture = () => { api.current = useApp(); return null; };
  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <AppProvider services={services}><Capture /><Device><Routing /></Device></AppProvider>
    </MemoryRouter>,
  );
  return { services, api, ...view };
}
