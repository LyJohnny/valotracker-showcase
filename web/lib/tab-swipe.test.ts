import { describe, expect, it } from 'vitest';
import {
  COMMIT_FRACTION, FLICK, FLICK_MIN, FLIP, LOCK, atRest, launchVelocity, lockAxis, neighbour, omegaFor, peerOffset,
  pushSample, releaseVelocity, rubber, rubberSlope, settleTarget, sideFor, stepFor, stepSpring, type Sample, type Spring,
} from './tab-swipe';

const W = 390;

describe('lockAxis', () => {
  it('waits until the finger has travelled LOCK', () => {
    expect(lockAxis(0, 0)).toBeNull();
    expect(lockAxis(LOCK - 1, 0)).toBeNull();
    expect(lockAxis(6, 6)).toBeNull();
  });
  it('a clear sideways move is a swipe, either way', () => {
    expect(lockAxis(24, 3)).toBe('h');
    expect(lockAxis(-24, -3)).toBe('h');
  });
  it('a clear vertical move is a scroll', () => {
    expect(lockAxis(2, 30)).toBe('v');
    expect(lockAxis(-2, -30)).toBe('v');
  });
  it('a vertical scroll that drifts sideways stays a scroll: 40 degrees off vertical is not a swipe', () => {
    // 30px down with 25px of drift: |dx| < 1.5 * |dy|.
    expect(lockAxis(25, 30)).toBe('v');
    // Even a 45 degree move is a scroll; only a mostly horizontal one is a swipe.
    expect(lockAxis(20, 20)).toBe('v');
  });
  it('the line sits at 1.5: 30 sideways against 20 is a swipe, against 21 it is not', () => {
    expect(lockAxis(30.1, 20)).toBe('h');
    expect(lockAxis(30, 20)).toBe('v');
  });
});

describe('neighbour', () => {
  const order = ['a', 'b', 'c'] as const;
  it('steps along the list', () => {
    expect(neighbour(order, 'b', 1)).toBe('c');
    expect(neighbour(order, 'b', -1)).toBe('a');
  });
  it('has nothing past either end and does not wrap', () => {
    expect(neighbour(order, 'a', -1)).toBeNull();
    expect(neighbour(order, 'c', 1)).toBeNull();
  });
  it('an unknown tab has no neighbours', () => {
    expect(neighbour(order, 'z' as never, 1)).toBeNull();
  });
});

describe('stepFor / peerOffset', () => {
  it('moving left reveals the next tab, right the previous, rest nothing', () => {
    expect(stepFor(-1)).toBe(1);
    expect(stepFor(1)).toBe(-1);
    expect(stepFor(0)).toBe(0);
  });
  it('the neighbour is always exactly one page away from the current one', () => {
    for (const x of [-W, -250, -1, 0, 1, 250, W]) {
      expect(Math.abs(peerOffset(x, W, 1) - x)).toBe(W);
      expect(Math.abs(peerOffset(x, W, -1) - x)).toBe(W);
    }
  });
  it('the neighbour comes in from the side the page is leaving towards', () => {
    expect(peerOffset(-100, W, 1)).toBe(W - 100);
    expect(peerOffset(100, W, -1)).toBe(100 - W);
    expect(peerOffset(-W, W, 1)).toBe(0);
    expect(peerOffset(W, W, -1)).toBe(0);
  });
});

describe('sideFor', () => {
  it('picks the side on first movement, whichever way', () => {
    expect(sideFor(-1, 0)).toBe(1);
    expect(sideFor(1, 0)).toBe(-1);
    expect(sideFor(0, 0)).toBe(0);
  });
  it('keeps the side while the finger stays on it', () => {
    expect(sideFor(-200, 1)).toBe(1);
    expect(sideFor(200, -1)).toBe(-1);
  });
  it('a tremble around rest does not swap tabs: the finger must get FLIP past it', () => {
    expect(sideFor(3, 1)).toBe(1);
    expect(sideFor(-3, -1)).toBe(-1);
    expect(sideFor(FLIP, 1)).toBe(1);
    expect(sideFor(0, 1)).toBe(1);
  });
  it('and then it does swap, so a swipe can be reversed past rest', () => {
    expect(sideFor(FLIP + 1, 1)).toBe(-1);
    expect(sideFor(-(FLIP + 1), -1)).toBe(1);
  });
  it('FLIP stays below the shortest commit, so a held side never decides a release', () => {
    expect(FLIP).toBeLessThan(FLICK_MIN);
  });
});

describe('rubber', () => {
  it('is zero at rest, follows the finger a little, and keeps its sign', () => {
    expect(rubber(0, W)).toBe(0);
    expect(rubber(40, W)).toBeGreaterThan(0);
    expect(rubber(-40, W)).toBeLessThan(0);
    expect(rubber(-40, W)).toBe(-rubber(40, W));
  });
  it('gives way: always less than the finger, and never past the screen however far it is dragged', () => {
    for (const d of [10, 100, 390, 2000, 1e6]) {
      expect(rubber(d, W)).toBeLessThan(d);
      expect(rubber(d, W)).toBeLessThan(W);
    }
  });
  it('grows monotonically', () => {
    let last = 0;
    for (let d = 5; d < 800; d += 5) {
      const r = rubber(d, W);
      expect(r).toBeGreaterThan(last);
      last = r;
    }
  });
  it('a zero or broken width cannot produce NaN', () => {
    expect(rubber(50, 0)).toBe(0);
    expect(rubber(50, Number.NaN)).toBe(0);
    expect(rubberSlope(50, 0)).toBe(1);
  });
  it('the slope is the real derivative', () => {
    for (const d of [0, 30, 150, 400]) {
      const h = 1e-3;
      expect(rubberSlope(d, W)).toBeCloseTo((rubber(d + h, W) - rubber(d - h, W)) / (2 * h), 4);
    }
  });
});

describe('settleTarget', () => {
  it('a slow release before a third of the width goes back', () => {
    expect(settleTarget(-W * COMMIT_FRACTION + 1, 0, W)).toBe(0);
    expect(settleTarget(W * COMMIT_FRACTION - 1, 0, W)).toBe(0);
  });
  it('a slow release past a third commits, towards the side it was dragged', () => {
    expect(settleTarget(-W * COMMIT_FRACTION - 1, 0, W)).toBe(-1);
    expect(settleTarget(W * COMMIT_FRACTION + 1, 0, W)).toBe(1);
  });
  it('a quick flick commits from a short drag', () => {
    expect(settleTarget(-FLICK_MIN, -FLICK, W)).toBe(-1);
    expect(settleTarget(FLICK_MIN, FLICK, W)).toBe(1);
    expect(settleTarget(-60, -0.8, W)).toBe(-1);
  });
  it('a flick that is too short or too slow does not', () => {
    expect(settleTarget(-(FLICK_MIN - 1), -2, W)).toBe(0);
    expect(settleTarget(-60, -(FLICK - 0.01), W)).toBe(0);
  });
  it('a flick back the other way cancels, even past a third', () => {
    expect(settleTarget(-200, 0.6, W)).toBe(0);
    expect(settleTarget(200, -0.6, W)).toBe(0);
  });
  it('dragged left then slowly back past rest is not a commit either way', () => {
    expect(settleTarget(0, 0, W)).toBe(0);
    expect(settleTarget(0, -1, W)).toBe(0);
  });
  it('a broken width never commits', () => {
    expect(settleTarget(-500, -2, 0)).toBe(0);
    expect(settleTarget(-500, -2, Number.NaN)).toBe(0);
  });
});

describe('release velocity', () => {
  const run = (pts: Array<[number, number]>): Sample[] => {
    const s: Sample[] = [];
    for (const [t, x] of pts) pushSample(s, t, x);
    return s;
  };
  it('reads the speed of a steady drag', () => {
    const s = run([[0, 0], [16, -8], [32, -16], [48, -24]]);
    expect(releaseVelocity(s, 50)).toBeCloseTo(-0.5, 5);
  });
  it('is zero when the finger rested before it lifted', () => {
    const s = run([[0, 0], [16, -40], [32, -80]]);
    expect(releaseVelocity(s, 32 + 200)).toBe(0);
  });
  it('is zero with one sample, none, or samples too close to divide', () => {
    expect(releaseVelocity([], 10)).toBe(0);
    expect(releaseVelocity(run([[0, 0]]), 5)).toBe(0);
    expect(releaseVelocity(run([[0, 0], [2, -50]]), 3)).toBe(0);
  });
  it('only counts the last 100ms: a slow start then a fast flick reads as the flick', () => {
    const s = run([[0, 0], [100, -10], [200, -20], [216, -50], [232, -80]]);
    expect(releaseVelocity(s, 235)).toBeLessThan(-1.5);
  });
  it('the window is bounded however long the drag runs', () => {
    const s: Sample[] = [];
    for (let t = 0; t < 5000; t += 16) pushSample(s, t, -t / 10);
    expect(s.length).toBeLessThanOrEqual(9);
  });
  it('points the way the finger went', () => {
    expect(releaseVelocity(run([[0, 0], [30, 30]]), 31)).toBeGreaterThan(0);
    expect(releaseVelocity(run([[0, 0], [30, -30]]), 31)).toBeLessThan(0);
  });
});

describe('the settle spring', () => {
  const omega = omegaFor();
  const run = (from: Spring, target: number, dtMs = 16) => {
    let s = from;
    let t = 0;
    while (!atRest(s, target) && t < 3000) {
      s = stepSpring(s, target, dtMs / 1000, omega);
      t += dtMs;
    }
    return { s, t };
  };

  it('arrives, from rest, in about its period', () => {
    const { t } = run({ x: -150, v: 0 }, 0);
    expect(t).toBeGreaterThan(250);
    expect(t).toBeLessThan(700);
  });
  it('lands exactly on the target', () => {
    const { s } = run({ x: -150, v: 0 }, 0);
    expect(Math.abs(s.x)).toBeLessThan(0.5);
  });
  it('is already at rest when it starts there', () => {
    expect(atRest({ x: 0, v: 0 }, 0)).toBe(true);
    expect(atRest({ x: 0.2, v: 2 }, 0)).toBe(true);
    expect(atRest({ x: 3, v: 0 }, 0)).toBe(false);
    expect(atRest({ x: 0, v: 40 }, 0)).toBe(false);
  });
  it('is exact: many small steps and one big step end in the same place', () => {
    const start = { x: -200, v: -900 };
    let a = start;
    for (let i = 0; i < 25; i++) a = stepSpring(a, 0, 0.01, omega);
    const b = stepSpring(start, 0, 0.25, omega);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.v).toBeCloseTo(b.v, 6);
  });
  it('survives a stalled frame: a huge dt does not blow up', () => {
    const s = stepSpring({ x: -300, v: 5000 }, 0, 5, omega);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
  });
  it('a flick keeps its speed: it covers the first half of the way faster than a drag released at rest', () => {
    const slow = stepSpring({ x: -150, v: 0 }, -W, 0.05, omega).x;
    const fast = stepSpring({ x: -150, v: launchVelocity(-150, -W, -2500, omega) }, -W, 0.05, omega).x;
    expect(fast).toBeLessThan(slow);
  });
  it('never overshoots the target when launched at the capped speed, from any distance', () => {
    for (const from of [-20, -150, -300, -380]) {
      for (const v of [-100, -1000, -6000, -60000]) {
        let s: Spring = { x: from, v: launchVelocity(from, -W, v, omega) };
        let furthest = s.x;
        for (let i = 0; i < 400; i++) {
          s = stepSpring(s, -W, 0.004, omega);
          furthest = Math.min(furthest, s.x);
        }
        expect(furthest).toBeGreaterThanOrEqual(-W - 0.01);
      }
    }
  });
  it('the uncapped speed would overshoot, so the cap is doing work', () => {
    let s: Spring = { x: -150, v: -60000 };
    let furthest = s.x;
    for (let i = 0; i < 400; i++) {
      s = stepSpring(s, -W, 0.004, omega);
      furthest = Math.min(furthest, s.x);
    }
    expect(furthest).toBeLessThan(-W - 5);
  });
  it('a release going away from the target keeps its speed and turns round smoothly', () => {
    expect(launchVelocity(-150, -W, 800, omega)).toBe(800);
    let s: Spring = { x: -150, v: 800 };
    let furthest = s.x;
    for (let i = 0; i < 400; i++) {
      s = stepSpring(s, -W, 0.004, omega);
      furthest = Math.max(furthest, s.x);
    }
    expect(Math.abs(s.x + W)).toBeLessThan(0.5);
    expect(furthest).toBeGreaterThan(-150);
  });
  it('is stable at every frame rate a phone can run', () => {
    for (const dt of [4, 8, 16.7, 33, 100]) {
      const { s } = run({ x: -250, v: -1200 }, -W, dt);
      expect(Math.abs(s.x + W)).toBeLessThan(0.5);
    }
  });
});
