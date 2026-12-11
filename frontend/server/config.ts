import { DEFAULTS } from '../src/config';

/** The chain the server talks to: env first, then the app's one set of network defaults. */
export function serverNetwork() {
  return {
    chainId: Number(process.env.CHAIN_ID ?? process.env.VITE_CHAIN_ID ?? DEFAULTS.network.chainId),
    name: process.env.CHAIN_NAME ?? DEFAULTS.network.name,
    nativeSymbol: process.env.NATIVE_SYMBOL ?? DEFAULTS.network.nativeSymbol,
  };
}

/** Server-side settings (never VITE_*: these are not shipped to the browser). */
export function serverConfig() {
  const domain = process.env.APP_DOMAIN ?? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (!domain) throw new Error('APP_DOMAIN is not set (the host users sign in on, e.g. lanner.nora-gh.workers.dev)');
  return { domain, chainId: serverNetwork().chainId };
}
