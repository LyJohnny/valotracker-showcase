'use client';

import { useEffect, useState } from 'react';

// A Home Screen app resumes from memory, so a deploy never reaches it until it's closed for good.
// This compares the build the page was loaded from with the one deployed (/api/version) when the app
// comes back to the front, and every few minutes while it stays open. A new build reloads the app on
// the spot, unless you're in the middle of something: then a banner offers the reload, and it
// happens by itself the next time the app goes to the background. Before the app's first trip to the
// background (the launch, which may open a page the service worker kept) it always waits for that trip.
const BUILD = process.env.APP_BUILD;
const POLL_MS = 5 * 60_000;
// Resume fires visibilitychange, focus and pageshow together: one check covers them.
const MIN_GAP_MS = 10_000;

async function deployedBuild(): Promise<string | null> {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return null;
    return ((await res.json()) as { build?: string }).build ?? null;
  } catch {
    return null;
  }
}

/** Reloading now would throw away what's on screen: an open sheet, or text being typed. */
function busy() {
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return true;
  return document.querySelector('.sheet-backdrop') !== null;
}

export default function UpdateWatcher() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !BUILD || BUILD === 'dev') return;
    let lastCheck = 0;
    let pending = false;
    let backgroundReload = true;
    // Until the app has been in the background once, this is the launch: the service worker may have
    // answered with the page it kept, a build behind, while it fetches the new one.
    let resumed = false;
    const openedAt = Date.now();

    const check = async () => {
      if (pending || document.visibilityState !== 'visible' || Date.now() - lastCheck < MIN_GAP_MS) return;
      lastCheck = Date.now();
      const deployed = await deployedBuild();
      if (!deployed || deployed === BUILD) return;
      pending = true;
      // Already reloaded for this build and still on the old one (a cached page came back): don't
      // loop, leave it to the banner.
      let tried = false;
      try {
        tried = sessionStorage.getItem('vshop:reloaded-for') === deployed;
        sessionStorage.setItem('vshop:reloaded-for', deployed);
      } catch {}
      if (tried) {
        // Only the banner from here: reloading on every trip to the background would loop too.
        backgroundReload = false;
        setReady(true);
      } else if (!resumed) {
        // Reloading now would cut into the launch (or into this first use of it): it waits for the next
        // trip to the background (onVisibility). Open for a while with the screen kept on: the banner.
        if (Date.now() - openedAt >= POLL_MS) setReady(true);
      } else if (busy()) setReady(true);
      else location.reload();
    };
    const onVisibility = () => {
      // Waiting for a quiet moment: going to the background is one, and nobody sees the reload.
      if (document.visibilityState === 'hidden') {
        resumed = true;
        if (pending && backgroundReload) location.reload();
        return;
      }
      void check();
    };

    // An old copy asking for a code file the deploy replaced: reload once, quietly (at most every 30 s, no loops).
    const onChunkError = (e: ErrorEvent | PromiseRejectionEvent) => {
      const err = 'reason' in e ? e.reason : e.error;
      if (!/ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(String(err?.name ?? '') + String(err?.message ?? err ?? ''))) return;
      try {
        if (Date.now() - Number(sessionStorage.getItem('vshop:chunk-reload') ?? 0) < 30_000) return;
        sessionStorage.setItem('vshop:chunk-reload', String(Date.now()));
      } catch {}
      location.reload();
    };
    window.addEventListener('error', onChunkError);
    window.addEventListener('unhandledrejection', onChunkError);

    void check();
    const poll = setInterval(() => void check(), POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('pageshow', onVisibility);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('pageshow', onVisibility);
      window.removeEventListener('error', onChunkError);
      window.removeEventListener('unhandledrejection', onChunkError);
    };
  }, []);

  if (!ready) return null;
  return (
    <div className="toast show update-toast" role="status">
      <span>ValoTracker was updated.</span>
      <button type="button" onClick={() => location.reload()}>Reload</button>
    </div>
  );
}
