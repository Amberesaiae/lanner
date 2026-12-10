import { useState } from 'react';
import { getThemeMode, setThemeMode, type ThemeMode } from '../lib/theme';

const OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(getThemeMode);
  const pick = (m: ThemeMode) => { setThemeMode(m); setMode(m); };
  return (
    <div style={{ margin: '18px 20px 0' }}>
      <div className="t-lbl" id="theme-lbl" style={{ marginBottom: 8 }}>Appearance</div>
      <div className="seg" role="radiogroup" aria-labelledby="theme-lbl">
        {OPTIONS.map((o) => (
          <button key={o.id} role="radio" aria-checked={mode === o.id} className={mode === o.id ? 'on' : ''} onClick={() => pick(o.id)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}
