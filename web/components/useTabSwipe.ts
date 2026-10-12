'use client';

import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import {
  EDGE, atRest, launchVelocity, lockAxis, neighbour, omegaFor, peerOffset, pushSample, releaseVelocity, rubber,
  rubberSlope, settleTarget, sideFor, stepSpring, type Sample, type Side, type Spring,
} from '@/lib/tab-swipe';

// Swipe left/right on a page to move to the next/previous tab. The page follows the finger, the
// neighbouring tab slides in beside it, and on release it settles like a spring that keeps the
// finger's speed. The maths is in lib/tab-swipe.ts; this file is the touch events and the DOM.
//
// How the two pages share the screen: the current tab stays where it is, in the document, so its
// scroll position (window.scrollY) and everything that reads it are untouched. The tab being revealed
// is mounted next to it as a fixed, scrollable pane (class pane-peer, see globals.css) holding its
// remembered scroll position. Both are moved with an inline transform, written straight from the
// touch handlers: nothing re-renders per frame. When the page has settled the neighbour becomes the
// current tab in place (same React element, so it is not mounted twice) and the old one is unmounted.
//
// What it leaves alone, on purpose:
//  - touches that begin within EDGE px of either side (iOS's own back/forward swipe lives there);
//  - touches that begin inside anything that scrolls sideways (the featured bundles, the chips);
//  - a sheet or dialog being open, the cold-launch splash, a keyboard being up, a second finger;
//  - a touch that starts as a scroll: the axis is decided once, after LOCK px, and never revisited, so
//    a vertical scroll that drifts sideways stays a scroll;
//  - the desktop layout, where the tab bar is a rail down the side.

export interface TabSwipeOptions<T extends string> {
  order: readonly T[];
  tab: T;
  /** The app's own answer: false while a sheet, an opened weapon or another player's page is up. */
  enabled: () => boolean;
  /** The DOM node of each mounted tab's pane. */
  panes: { current: Partial<Record<T, HTMLElement | null>> };
  /** Where a tab was last scrolled to, for the pane that is about to be shown. */
  scrollOf: (tab: T) => number;
  /** Mounts the tab being revealed, or unmounts it with null. Always called inside flushSync. */
  setPeer: (tab: T | null) => void;
  /** The tab a released page is heading for, so the bar follows at once; null when the page comes back. */
  setHeaded: (tab: T | null) => void;
  /** Makes the move for real once the page has settled: the same as tapping that tab. */
  commit: (tab: T) => void;
}

type Phase = 'idle' | 'pending' | 'ignore' | 'drag' | 'still' | 'settle';

/** Anything under the finger that scrolls sideways on its own keeps the touch. */
function insideSideScroller(el: Element): boolean {
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth <= n.clientWidth + 1) continue;
    const overflow = getComputedStyle(n).overflowX;
    if (overflow === 'auto' || overflow === 'scroll') return true;
  }
  return false;
}

export function useTabSwipe<T extends string>(options: TabSwipeOptions<T>) {
  const opts = useRef(options);
  useEffect(() => { opts.current = options; });
  const control = useRef<{ interrupt: () => boolean; reset: () => void }>({ interrupt: () => false, reset: () => {} });

  useEffect(() => {
    const g = {
      phase: 'idle' as Phase,
      id: -1,
      startX: 0,
      startY: 0,
      scrollY0: 0,
      width: 0,
      x0: 0,
      raw: 0,
      x: 0,
      side: 0 as 0 | Side,
      peer: null as T | null,
      commitTo: null as T | null,
      samples: [] as Sample[],
      target: 0,
      spring: { x: 0, v: 0 } as Spring,
      last: 0,
      raf: 0,
      reduced: false,
      swallowUntil: 0,
    };
    const omega = omegaFor();
    const doc = document.documentElement;

    const clear = () => {
      for (const el of Object.values(opts.current.panes.current) as Array<HTMLElement | null | undefined>) {
        if (!el) continue;
        el.style.transform = '';
        el.style.visibility = '';
      }
    };

    /** Writes both pages' positions. Cheap: this is the whole per-frame cost of the gesture. */
    const apply = () => {
      const { tab, panes } = opts.current;
      const cur = panes.current[tab];
      if (cur) cur.style.transform = `translate3d(${g.x}px,0,0)`;
      const peer = g.peer && g.side ? panes.current[g.peer] : null;
      if (peer && g.side) {
        peer.style.transform = `translate3d(${peerOffset(g.x, g.width, g.side)}px,0,0)`;
        peer.style.visibility = 'visible';
      }
    };

    const mountPeer = (next: T | null) => {
      if (g.peer === next) return;
      g.peer = next;
      // Synchronously, so the neighbour is in the DOM and placed before the next frame is painted.
      flushSync(() => opts.current.setPeer(next));
      if (next) {
        const el = opts.current.panes.current[next];
        const top = opts.current.scrollOf(next);
        if (el) el.scrollTop = top;
        // The tab renders from what it showed last, so it is usually tall enough already; if it isn't yet, try again a frame later.
        if (el && top > 0) requestAnimationFrame(() => { if (g.peer === next) el.scrollTop = top; });
      }
      apply();
    };

    const finish = () => {
      cancelAnimationFrame(g.raf);
      const to = g.commitTo;
      g.phase = 'idle';
      g.peer = null;
      g.side = 0;
      g.commitTo = null;
      g.x = 0;
      g.raw = 0;
      flushSync(() => {
        // Committed: the neighbour takes over in place. Cancelled: it goes away.
        if (to) opts.current.commit(to);
        opts.current.setPeer(null);
        opts.current.setHeaded(null);
      });
      clear();
    };

    /** Drops the gesture without finishing it, whatever state it is in. Safe to call from an effect. */
    const reset = () => {
      cancelAnimationFrame(g.raf);
      const was = g.phase !== 'idle' || g.peer !== null;
      g.phase = 'idle';
      g.peer = null;
      g.side = 0;
      g.commitTo = null;
      g.x = 0;
      g.raw = 0;
      clear();
      if (was) {
        opts.current.setPeer(null);
        opts.current.setHeaded(null);
      }
    };

    const frame = (now: number) => {
      // The first frame has no previous one; a stalled frame must not throw the page across the screen.
      const dt = g.last ? Math.min((now - g.last) / 1000, 1 / 20) : 1 / 60;
      g.last = now;
      g.spring = stepSpring(g.spring, g.target, dt, omega);
      if (atRest(g.spring, g.target)) {
        g.x = g.target;
        apply();
        finish();
        return;
      }
      g.x = g.spring.x;
      apply();
      g.raf = requestAnimationFrame(frame);
    };

    const settle = (target: number, v: number) => {
      g.phase = 'settle';
      g.target = target;
      g.spring = { x: g.x, v: launchVelocity(g.x, target, v, omega) };
      g.last = 0;
      g.raf = requestAnimationFrame(frame);
    };

    /** Where the page is for the finger's current offset: follows it, or gives way at the end of the list. */
    const track = () => {
      const { order, tab } = opts.current;
      g.side = sideFor(g.raw, g.side);
      const next = g.side ? neighbour(order, tab, g.side) : null;
      if (g.side && !next) {
        g.x = rubber(g.raw, g.width);
        mountPeer(null);
      } else {
        g.x = Math.max(-g.width, Math.min(g.width, g.raw));
        mountPeer(next);
      }
      apply();
    };

    const startAllowed = (e: TouchEvent, x: number) => {
      if (doc.hasAttribute('data-preboot')) return false;
      if (!opts.current.enabled()) return false;
      if (matchMedia('(min-width: 1024px)').matches) return false;
      if (x < EDGE || x > doc.clientWidth - EDGE) return false;
      if (document.querySelector('[aria-modal="true"]')) return false;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el.closest('.tabbar, input, textarea, select, [contenteditable="true"]')) return false;
      return !insideSideScroller(el);
    };

    const ours = (list: TouchList) => Array.from(list).find(t => t.identifier === g.id);

    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length > 1) {
        // A second finger is a pinch or a different gesture, never a swipe. One already dragging keeps going.
        if (g.phase === 'pending') g.phase = 'ignore';
        return;
      }
      if (g.phase === 'settle' && !(e.target instanceof Element && e.target.closest('.tabbar'))) {
        // Caught mid-flight: pick the page up where it is. Whatever the finger lands on must not be tapped.
        cancelAnimationFrame(g.raf);
        g.phase = 'drag';
        g.id = touch.identifier;
        g.startX = touch.clientX;
        g.x0 = g.x;
        g.raw = g.x;
        g.commitTo = null;
        g.samples.length = 0;
        pushSample(g.samples, e.timeStamp, touch.clientX);
        g.swallowUntil = performance.now() + 400;
        opts.current.setHeaded(null);
        return;
      }
      // A touch that began before and whose end we never saw: start clean.
      if (g.phase !== 'idle') reset();
      if (!startAllowed(e, touch.clientX)) {
        g.phase = 'ignore';
        g.id = touch.identifier;
        return;
      }
      g.phase = 'pending';
      g.id = touch.identifier;
      g.startX = touch.clientX;
      g.startY = touch.clientY;
      g.scrollY0 = window.scrollY;
      g.width = doc.clientWidth;
      g.x0 = 0;
      g.raw = 0;
      g.x = 0;
      g.side = 0;
      g.samples.length = 0;
      g.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    };

    const onMove = (e: TouchEvent) => {
      if (g.phase === 'idle' || g.phase === 'ignore' || g.phase === 'settle') return;
      const touch = ours(e.touches);
      if (!touch) return;
      if (g.phase === 'pending') {
        const dx = touch.clientX - g.startX;
        const dy = touch.clientY - g.startY;
        const axis = lockAxis(dx, dy);
        if (!axis) return;
        // Decided once. A scroll that has begun (the page moved, or is still coasting from a flick) or one
        // that started upwards/downwards stays a scroll, however far sideways the finger drifts later.
        if (axis === 'v' || Math.abs(window.scrollY - g.scrollY0) > 1 || !opts.current.enabled()) {
          g.phase = 'ignore';
          return;
        }
        g.phase = g.reduced ? 'still' : 'drag';
        // The page starts from rest under the finger: the slop before the lock is not part of the drag.
        g.startX = touch.clientX;
        g.samples.length = 0;
        pushSample(g.samples, e.timeStamp, touch.clientX);
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (e.cancelable) e.preventDefault();
      pushSample(g.samples, e.timeStamp, touch.clientX);
      g.raw = g.x0 + touch.clientX - g.startX;
      if (g.phase === 'drag') track();
    };

    const onEnd = (e: TouchEvent) => {
      if (g.phase === 'idle' || g.phase === 'settle') return;
      if (!ours(e.changedTouches)) return;
      if (g.phase === 'pending' || g.phase === 'ignore') {
        g.phase = 'idle';
        return;
      }
      const { order, tab } = opts.current;
      const cancelled = e.type === 'touchcancel';
      const vx = cancelled ? 0 : releaseVelocity(g.samples, e.timeStamp);
      const dir = cancelled ? 0 : settleTarget(g.raw, vx, g.width);

      if (g.phase === 'still') {
        // Reduced motion: nothing followed the finger, so the answer is just as sudden.
        g.phase = 'idle';
        const next = dir ? neighbour(order, tab, dir === -1 ? 1 : -1) : null;
        if (next) opts.current.commit(next);
        return;
      }

      // Only a mounted neighbour on the side the page was dragged towards can be committed to.
      const next = dir !== 0 && g.peer && g.side === -dir ? g.peer : null;
      g.commitTo = next;
      if (next) opts.current.setHeaded(next);
      // The finger's speed in the page's own terms: past the end of the list the page moves less than it.
      const slope = g.peer ? 1 : rubberSlope(g.raw, g.width);
      settle(next ? dir * g.width : 0, vx * 1000 * slope);
    };

    const onClick = (e: MouseEvent) => {
      if (performance.now() < g.swallowUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onHide = () => { if (document.visibilityState === 'hidden') reset(); };

    control.current = {
      // A tab tapped while a page is moving: complete (or drop) the move at once. True if there was one,
      // so the tap itself can be spent on stopping it rather than acting on a half-finished screen.
      interrupt: () => {
        if (g.phase === 'settle') {
          g.x = g.target;
          apply();
          finish();
          return true;
        }
        if (g.phase === 'drag' || g.phase === 'still') {
          reset();
          return true;
        }
        return false;
      },
      reset,
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });
    window.addEventListener('click', onClick, true);
    window.addEventListener('resize', reset);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      reset();
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('resize', reset);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  return control;
}
