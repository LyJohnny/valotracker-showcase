'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

// Long enough to be seen: a refresh answered from cache would otherwise flash by unnoticed.
const MIN_SPIN = 600;
const SHOW_RESULT = 2600;

// False while rendering on the server and during hydration, true afterwards: the toast is
// portalled to the body, which only exists in the browser, and the two renders have to match.
const useInBrowser = () => useSyncExternalStore(() => () => {}, () => true, () => false);

function ago(t: number, now: number) {
  const mins = Math.floor((now - t) / 60_000);
  if (mins < 0) return '';
  if (mins < 1) return 'Updated just now';
  if (mins < 60) return `Updated ${mins}m ago`;
  if (mins < 1440) return `Updated ${Math.floor(mins / 60)}h ago`;
  return `Updated ${Math.floor(mins / 1440)}d ago`;
}

/**
 * Refresh with feedback you can't miss: the arrow spins while it works, then the button turns
 * into a tick (or a warning), a toast says what happened, the "Updated …" note beside it resets,
 * and phones that can, tick. `onRefresh` resolves to false when the refresh failed. `busy` spins
 * it for loads the button didn't start. `updatedAt` is when the data on screen is from.
 */
export default function RefreshButton({ onRefresh, busy = false, label = 'Refresh', what = 'Data', updatedAt }: {
  onRefresh: () => Promise<boolean | void>;
  busy?: boolean;
  label?: string;
  what?: string;
  updatedAt?: number;
}) {
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inBrowser = useInBrowser();

  useEffect(() => {
    // Keeps "Updated 2m ago" honest while the screen sits open.
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(tick);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const run = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    setState('working');
    const [ok] = await Promise.all([onRefresh().catch(() => false), new Promise(r => setTimeout(r, MIN_SPIN))]);
    setNow(Date.now());
    setState(ok === false ? 'failed' : 'done');
    // A short tick on success, two on failure. iOS ignores it; Android feels it.
    try { navigator.vibrate?.(ok === false ? [20, 60, 20] : 12); } catch {}
    timer.current = setTimeout(() => setState('idle'), SHOW_RESULT);
  }, [onRefresh]);

  const spinning = state === 'working' || (busy && state === 'idle');
  const note = !inBrowser ? '' : spinning ? 'Updating…' : updatedAt ? ago(updatedAt, now) : '';
  const toast = state === 'done' ? `${what} updated` : state === 'failed' ? `Couldn't refresh — showing what was saved` : '';

  return (
    <span className="refresh-wrap">
      {note && <span className={`refresh-when ${state === 'done' ? 'fresh' : ''}`}>{note}</span>}
      <button className={`refresh refresh-${spinning ? 'working' : state}`} onClick={run} disabled={state === 'working'} aria-label={label} aria-busy={spinning}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {state === 'done' && <path d="M5 12.5l4.5 4.5L19 7.5" />}
          {state === 'failed' && <path d="M12 6v8M12 18h.01" />}
          {(state === 'idle' || state === 'working') && <path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5" />}
        </svg>
      </button>
      {/* Portalled to the body so no sticky bar or scrolling panel can clip it. */}
      {inBrowser && createPortal(
        <div className={`toast ${toast ? 'show' : ''} ${state === 'failed' ? 'toast-failed' : ''}`} role="status" aria-live="polite">
          {toast && <><b aria-hidden>{state === 'failed' ? '!' : '✓'}</b>{toast}</>}
        </div>,
        document.body,
      )}
    </span>
  );
}
