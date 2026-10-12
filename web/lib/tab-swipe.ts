// Swiping between tabs: the numbers and the maths, kept pure so they can be tested. The
// touch handling and the DOM live in components/useTabSwipe.ts.
//
// Conventions: `x` is how far the current page has moved from rest, in px, negative = left. A
// finger moving left (x < 0) reveals the NEXT tab on the right; moving right reveals the previous.
// Velocities are px/ms for the finger and px/s inside the spring.

/** iOS owns the first 28px of either edge (swipe back/forward); a tab swipe never starts there. */
export const EDGE = 28;
/** Finger travel before it is decided whether a touch is a swipe or a scroll. */
export const LOCK = 10;
/** Sideways must beat vertical by this much. Stricter than the 1.2 of an edge swipe: this gesture
 *  starts anywhere on the page, so a vertical scroll that drifts must stay a scroll. */
export const H_RATIO = 1.5;
/** A release at least this fast (px/ms) and past FLICK_MIN px decides by direction, not distance. */
export const FLICK = 0.35;
export const FLICK_MIN = 30;
/** A slow release past a third of the width commits. */
export const COMMIT_FRACTION = 1 / 3;
/** The page settles like a critically damped spring of this period: no bounce, but it keeps the
 *  speed of the finger. The motion is visible for about 1.3x this (the spring's tail is sub-pixel);
 *  0.4 read as sluggish in a simulator recording (0.6s of visible movement), 0.32 lands near 0.4s. */
export const SETTLE_SECONDS = 0.32;
/** Samples older than this don't count towards the release velocity; a pause before lifting is a stop. */
export const VELOCITY_WINDOW_MS = 100;
export const VELOCITY_STALE_MS = 80;

export type Axis = 'h' | 'v';

/** Null until the finger has travelled LOCK; then fixed for the rest of the touch. */
export function lockAxis(dx: number, dy: number): Axis | null {
  if (Math.hypot(dx, dy) < LOCK) return null;
  return Math.abs(dx) > Math.abs(dy) * H_RATIO ? 'h' : 'v';
}

/** The tab one step away from `current`, or null at either end (the list doesn't wrap). */
export function neighbour<T>(order: readonly T[], current: T, step: -1 | 1): T | null {
  const i = order.indexOf(current);
  if (i < 0) return null;
  return order[i + step] ?? null;
}

/** Which neighbour a page offset is revealing: the next tab while moved left, the previous while moved right. */
export function stepFor(x: number): -1 | 0 | 1 {
  return x < 0 ? 1 : x > 0 ? -1 : 0;
}

/** Which side the page behind sits on: 1 = to the right (the next tab), -1 = to the left (the previous). */
export type Side = -1 | 1;

/** Where the revealed neighbour sits: exactly one page beyond the current one, on its own side. */
export function peerOffset(x: number, width: number, side: Side): number {
  return side === 1 ? x + width : x - width;
}

/** A drag must get this far past rest before the page behind swaps sides. Without it a finger
 *  trembling around rest would unmount one tab and mount the other on every pixel. */
export const FLIP = 8;

/** The side to show given where the finger is and which side is already mounted (0 = none yet). */
export function sideFor(raw: number, current: 0 | Side): 0 | Side {
  const want = stepFor(raw);
  if (want === 0 || want === current) return current;
  return current === 0 || Math.abs(raw) > FLIP ? want : current;
}

/**
 * iOS's rubber band for a drag past the end: the page follows the finger less and less and can never
 * leave the screen. `c` = 0.55 is UIKit's constant.
 */
export function rubber(x: number, width: number, c = 0.55): number {
  if (!(width > 0)) return 0;
  const d = Math.abs(x);
  return Math.sign(x) * (1 - 1 / ((d * c) / width + 1)) * width;
}

/** d(rubber)/dx, to carry the finger's speed into the spring after a release in the band. */
export function rubberSlope(x: number, width: number, c = 0.55): number {
  if (!(width > 0)) return 1;
  const k = (Math.abs(x) * c) / width + 1;
  return c / (k * k);
}

/**
 * Where a released page settles: -1 = on the next tab, 1 = on the previous one, 0 = back where it was.
 * `x` is the page's offset and `vx` the finger's velocity in px/ms. A fast release decides by direction
 * (and a fast flick back the other way cancels); a slow one by whether a third of the width was crossed.
 */
export function settleTarget(x: number, vx: number, width: number): -1 | 0 | 1 {
  if (!(width > 0) || x === 0) return 0;
  const way = Math.sign(x) as -1 | 1;
  if (Math.abs(vx) >= FLICK && Math.abs(x) >= FLICK_MIN) return Math.sign(vx) === way ? way : 0;
  return Math.abs(x) >= width * COMMIT_FRACTION ? way : 0;
}

export interface Sample { t: number; x: number }

/** Keeps the last VELOCITY_WINDOW_MS of finger positions (mutates `samples`). */
export function pushSample(samples: Sample[], t: number, x: number): void {
  samples.push({ t, x });
  while (samples.length > 2 && t - samples[0].t > VELOCITY_WINDOW_MS) samples.shift();
}

/** Finger velocity in px/ms at `now`: zero if it stopped before lifting or there is too little to read. */
export function releaseVelocity(samples: readonly Sample[], now: number): number {
  const last = samples[samples.length - 1];
  if (!last || now - last.t > VELOCITY_STALE_MS) return 0;
  const first = samples.find(s => last.t - s.t <= VELOCITY_WINDOW_MS) ?? samples[0];
  const dt = last.t - first.t;
  return dt >= 8 ? (last.x - first.x) / dt : 0;
}

export interface Spring { x: number; v: number }

/** ω for a critically damped spring that has all but ~1.4% of its travel done after `seconds`. */
export const omegaFor = (seconds = SETTLE_SECONDS) => (2 * Math.PI) / seconds;

/**
 * The speed to start a settle with: the finger's, but never faster than the spring can take towards
 * the target without overshooting (a pager that overshoots shows the gap behind it). Speed away from
 * the target is kept as it is.
 */
export function launchVelocity(x: number, target: number, v: number, omega = omegaFor()): number {
  const gap = target - x;
  const limit = omega * Math.abs(gap);
  return Math.sign(gap) === Math.sign(v) ? Math.sign(v) * Math.min(Math.abs(v), limit) : v;
}

/** One exact step of a critically damped spring towards `target`, stable for any `dt` (seconds). */
export function stepSpring(s: Spring, target: number, dt: number, omega = omegaFor()): Spring {
  const a = s.x - target;
  const b = s.v + omega * a;
  const e = Math.exp(-omega * dt);
  return { x: target + (a + b * dt) * e, v: (b - omega * (a + b * dt)) * e };
}

/** Close enough to stop animating and snap: under half a pixel and slower than 5px/s. */
export const atRest = (s: Spring, target: number) => Math.abs(s.x - target) < 0.5 && Math.abs(s.v) < 5;
