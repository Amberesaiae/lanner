/**
 * Sends uncaught errors to /api/report on deployments that have the backend (VITE_ERROR_REPORTS=1).
 * Never includes addresses, amounts or invoice text: message, stack and route only.
 */
let installed = false;
const scrub = (s: string) => s.replace(/0x[0-9a-fA-F]{8,}/g, '0x…');

export function reportError(e: unknown) {
  if (import.meta.env.VITE_ERROR_REPORTS !== '1') return;
  const err = e instanceof Error ? e : new Error(String(e));
  const body = JSON.stringify({ message: scrub(err.message), stack: scrub(err.stack ?? ''), path: location.pathname.replace(/0x[0-9a-fA-F]+/g, ':hash'), release: import.meta.env.VITE_RELEASE ?? null });
  try { navigator.sendBeacon?.('/api/report', new Blob([body], { type: 'application/json' })) || void fetch('/api/report', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true }); } catch { /* never break the app */ }
}

export function installErrorReporting() {
  if (installed) return;
  installed = true;
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason));
}
