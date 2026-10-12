// Slows passphrase guessing: a handful of wrong tries from one address locks that address out
// for the rest of the window. Counts live in storage because serverless instances share no memory.
// The read-modify-write isn't atomic, so simultaneous tries can undercount slightly — fine for a brake.
import crypto from 'node:crypto';
import { readJson, writeJson } from './storage';

const KEY = 'login-attempts.json';
const WINDOW = 15 * 60_000;
const MAX_FAILURES = 8;
const MAX_TRACKED = 500;

type Attempts = Record<string, { n: number; first: number }>;

/** The caller's address, hashed so raw IPs are never stored. Vercel sets x-forwarded-for itself. */
export function clientKey(req: Request): string {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown';
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

const live = (all: Attempts, now: number): Attempts => Object.fromEntries(Object.entries(all ?? {}).filter(([, a]) => a && now - a.first < WINDOW));

/** Seconds left on the lockout, or 0 when this caller may try. */
export async function lockedFor(who: string): Promise<number> {
  const now = Date.now();
  const mine = live((await readJson<Attempts>(KEY).catch(() => null)) ?? {}, now)[who];
  return mine && mine.n >= MAX_FAILURES ? Math.ceil((mine.first + WINDOW - now) / 1000) : 0;
}

/** Records the outcome of a try. A success clears the caller's slate. */
export async function recordAttempt(who: string, ok: boolean) {
  const now = Date.now();
  const all = live((await readJson<Attempts>(KEY).catch(() => null)) ?? {}, now);
  if (ok) {
    if (!all[who]) return;
    delete all[who];
  } else {
    all[who] = { n: (all[who]?.n ?? 0) + 1, first: all[who]?.first ?? now };
  }
  // Oldest first out, so a flood of addresses can't grow the record without bound.
  const kept = Object.entries(all).sort((a, b) => b[1].first - a[1].first).slice(0, MAX_TRACKED);
  await writeJson(KEY, Object.fromEntries(kept)).catch(() => {});
}
