/** Server-side settings (never VITE_*: these are not shipped to the browser). */
export function serverConfig() {
  const domain = process.env.APP_DOMAIN ?? process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  const chainId = Number(process.env.CHAIN_ID ?? process.env.VITE_CHAIN_ID ?? 44005);
  if (!domain) throw new Error('APP_DOMAIN is not set (the host users sign in on, e.g. lanner.nora-gh.workers.dev)');
  return { domain, chainId };
}
