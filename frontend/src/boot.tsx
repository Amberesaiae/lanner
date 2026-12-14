import { useCallback, useEffect, useState } from 'react';
import App from './App';
import { ConfigError, migrateLegacyStorageKey, parseConfig } from './config';
import { createServices, type Services } from './services';

/** Reads config, wires the services, and explains any failure instead of rendering a blank page. */
export function Boot() {
  const [state, setState] = useState<{ services?: Services; error?: Error }>({});
  const start = useCallback(async () => {
    setState({});
    try {
      const env = { ...(import.meta.env as Record<string, string | undefined>) };
      // Hybrid entry: ?mode=chain|demo (persisted) overrides the build-time
      // data source, so one deployment serves demo-first + real wallet.
      const asked = new URLSearchParams(location.search).get('mode');
      if (asked === 'chain' || asked === 'demo') localStorage.setItem('lanner.mode', asked);
      const mode = localStorage.getItem('lanner.mode');
      if (mode === 'chain' || mode === 'demo') env.VITE_DATA_SOURCE = mode;
      const config = parseConfig(env);
      migrateLegacyStorageKey(localStorage, config.storageKey);
      setState({ services: await createServices(config) });
    } catch (e) {
      setState({ error: e instanceof Error ? e : new Error(String(e)) });
    }
  }, []);
  useEffect(() => { void start(); }, [start]);

  if (state.services) return <App services={state.services} />;
  return (
    <div className="stage"><div className="device">
      {state.error instanceof ConfigError ? (
        <div className="state" role="alert">
          <h1 className="t-h2">Configuration needs attention</h1>
          <ul style={{ textAlign: 'left', font: '500 13px/1.5 var(--f-app)', color: 'var(--fg2)', paddingLeft: 18, maxWidth: 320 }}>{state.error.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          <p className="t-lbl">See .env.example</p>
        </div>
      ) : state.error ? (
        <div className="state" role="alert">
          <h1 className="t-h2">Can’t reach Aevum Testnet</h1>
          <p className="t-body">The real-wallet path needs the network. Check your connection and try again, or use the demo — it works offline.</p>
          <div style={{ width: 240, display: 'grid', gap: 10 }}>
            <button className="btn ink" onClick={start}>Try again</button>
            <button className="btn line" onClick={() => { localStorage.setItem('lanner.mode', 'demo'); location.assign('/welcome?mode=demo&auth=1'); }}>Use the demo instead</button>
          </div>
        </div>
      ) : (
        <div className="state" role="status" aria-label="Starting"><div className="skeleton" style={{ width: 120, height: 120, borderRadius: 60 }} /></div>
      )}
    </div></div>
  );
}
