import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../test/harness';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('welcome auto-slide', () => {
  it('auto-advances, pauses while held, and stops on the last slide', async () => {
    await mount('fresh', '/welcome');
    await screen.findByText(/get paid in stablecoins/i, {}, { timeout: 4000 });

    vi.useFakeTimers();
    // Held by touch: no advance past the interval.
    const region = screen.getByRole('region', { name: /welcome to lanner/i });
    fireEvent.pointerDown(region, { clientX: 200 });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByText(/get paid in stablecoins/i)).toBeInTheDocument();
    fireEvent.pointerUp(window);

    // Released: advances after a fresh interval, then to the last slide.
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(screen.getByText(/an ai agent pays your bills/i)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(screen.getByText(/the right wallet/i)).toBeInTheDocument();

    // Final slide: no looping past the CTA.
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByText(/the right wallet/i)).toBeInTheDocument();
  });

  it('does not auto-advance with prefers-reduced-motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('prefers-reduced-motion'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await mount('fresh', '/welcome');
    await screen.findByText(/get paid in stablecoins/i, {}, { timeout: 4000 });
    vi.useFakeTimers();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByText(/get paid in stablecoins/i)).toBeInTheDocument();
  });
});
