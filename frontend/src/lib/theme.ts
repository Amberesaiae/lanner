export type ThemeMode = 'light' | 'dark' | 'system';
const KEY = 'lanner.theme';
const META = { light: '#F5C518', dark: '#0e0f11' } as const;
const mq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

export function getThemeMode(): ThemeMode {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark') return v; } catch { /* storage blocked */ }
  return 'system';
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'system' ? (mq()?.matches ? 'dark' : 'light') : mode;
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mode === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', mode);
  const eff = resolveTheme(mode);
  root.style.colorScheme = eff;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
  meta.content = META[eff];
}

export function setThemeMode(mode: ThemeMode): void {
  try { if (mode === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch { /* ignore */ }
  applyTheme(mode);
}

/** Apply the saved mode and follow OS changes while in System mode. */
export function initTheme(): void {
  applyTheme(getThemeMode());
  mq()?.addEventListener?.('change', () => { if (getThemeMode() === 'system') applyTheme('system'); });
}
