import { Pic } from './ui/primitives';
import { useCallback, useEffect, useState } from 'react';
import App from './App';
import { ConfigError, parseConfig } from './config';
import { createServices, type Services } from './services';
import { ErrorState } from './ui/shell';

/** Reads config, wires the services, and explains any failure instead of rendering a blank page. */
export function Boot() {
  const [state, setState] = useState<{ services?: Services; error?: Error }>({});
  const start = useCallback(async () => {
    setState({});
    try {
      const config = parseConfig(import.meta.env as Record<string, string | undefined>);
      setState({ services: await createServices(config) });
    } catch (e) {
      setState({ error: e instanceof Error ? e : new Error(String(e)) });
    }
  }, []);
  useEffect(() => { void start(); }, [start]);

  if (state.services) {
    const { Shell } = state.services;
    return Shell ? <Shell><App services={state.services} /></Shell> : <App services={state.services} />;
  }
  return (
    <div className="stage"><div className="device">
      {state.error instanceof ConfigError ? (
        <div className="state" role="alert">
          <Pic name="config-error" alt="" width={96} />
          <h1 className="t-h2">Configuration needs attention</h1>
          <ul style={{ textAlign: 'left', font: '500 13px/1.5 var(--f-app)', color: 'var(--fg2)', paddingLeft: 18, maxWidth: 320 }}>{state.error.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          <p className="t-lbl">See .env.example</p>
        </div>
      ) : state.error ? (
        <ErrorState art="network-off" title="Can’t reach the network" body={state.error.message} onRetry={start} />
      ) : (
        <div className="state" role="status" aria-label="Starting"><div className="skeleton" style={{ width: 120, height: 120, borderRadius: 60 }} /></div>
      )}
    </div></div>
  );
}
