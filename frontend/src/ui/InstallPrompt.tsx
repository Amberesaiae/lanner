import { useEffect, useState } from 'react';
import { installPrompt, isIosSafari, isStandalone } from '../lib/pwa';
import { Icon } from './Icon';

const DISMISS_KEY = 'lanner.installDismissed';

const dismissed = () => {
  try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
};

/** Tasteful install action: shown only when installable, never when already
    installed, dismissible and remembered. iOS Safari gets the manual hint. */
export function InstallPrompt() {
  const [, setTick] = useState(0);
  const [gone, setGone] = useState(dismissed);
  const [hint, setHint] = useState(false);

  useEffect(() => installPrompt.subscribe(() => setTick((n) => n + 1)), []);

  if (gone || isStandalone()) return null;
  const canPrompt = installPrompt.get() != null;
  const ios = !canPrompt && isIosSafari();
  if (!canPrompt && !ios) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* storage blocked */ }
    setGone(true);
  };

  return (
    <div className="install-pwa">
      <button
        type="button"
        className="install-pwa-main"
        onClick={() => { if (canPrompt) void installPrompt.show(); else setHint((h) => !h); }}
        aria-expanded={ios ? hint : undefined}
      >
        <Icon name="add" size={16} /> Install Lanner
      </button>
      <button type="button" className="install-pwa-x" onClick={dismiss} aria-label="Dismiss install prompt">
        <Icon name="x" size={13} />
      </button>
      {ios && hint && (
        <p className="install-pwa-hint" role="note">
          Tap Share, then “Add to Home Screen”.
        </p>
      )}
    </div>
  );
}
