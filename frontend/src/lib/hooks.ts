import { useCallback, useState } from 'react';

/** Run an async action with a busy flag and an error message. */
export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
    setBusy(true);
    setError(null);
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.');
      return { ok: false };
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
