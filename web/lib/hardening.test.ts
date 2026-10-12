import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, detailedMatch, resetWorld, serveHistory, storeMatches, stubAssets, world } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);
const notify = vi.fn<(title: string, body: string) => Promise<void>>(async () => {});
vi.mock('./push', () => ({ notify: (title: string, body: string) => notify(title, body) }));

import { clientKey, lockedFor, recordAttempt } from './throttle';
import { alertIfSessionExpired } from './relink-alert';
import { getMatch, getStats } from './stats';

const from = (ip: string) => clientKey(new Request('https://x/', { headers: { 'x-forwarded-for': ip } }));

beforeEach(() => {
  resetWorld();
  stubAssets();
  notify.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('passphrase throttle', () => {
  it('locks an address out after 8 wrong tries, and not before', async () => {
    const who = from('1.2.3.4');
    for (let i = 0; i < 7; i++) await recordAttempt(who, false);
    expect(await lockedFor(who)).toBe(0);
    await recordAttempt(who, false);
    expect(await lockedFor(who)).toBeGreaterThan(14 * 60);
  });

  it('keeps addresses apart, and never stores the address itself', async () => {
    for (let i = 0; i < 8; i++) await recordAttempt(from('1.2.3.4'), false);
    expect(await lockedFor(from('5.6.7.8'))).toBe(0);
    expect(JSON.stringify([...world.files])).not.toContain('1.2.3.4');
  });

  it('takes the first forwarded address, so a spoofed tail does not dodge the count', async () => {
    expect(from('1.2.3.4, 9.9.9.9')).toBe(from('1.2.3.4'));
    expect(from('1.2.3.4')).not.toBe(from('9.9.9.9'));
    expect(clientKey(new Request('https://x/'))).toBe(clientKey(new Request('https://x/')));
  });

  it('forgives on success, and lets the window run out', async () => {
    const who = from('1.2.3.4');
    for (let i = 0; i < 7; i++) await recordAttempt(who, false);
    await recordAttempt(who, true);
    await recordAttempt(who, false);
    expect(await lockedFor(who)).toBe(0);

    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 8; i++) await recordAttempt(who, false);
    expect(await lockedFor(who)).toBeGreaterThan(0);
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1000);
    expect(await lockedFor(who)).toBe(0);
  });

  it('measures the window from the first wrong try, so old mistakes age out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const who = from('1.2.3.4');
    await recordAttempt(who, false);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await recordAttempt(who, false);
    // Sixteen minutes after the first: both have aged out, so six more is only six.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    for (let i = 0; i < 6; i++) await recordAttempt(who, false);
    expect(await lockedFor(who)).toBe(0);
  });

  it('caps how many addresses it tracks, and survives a corrupt record', async () => {
    for (let i = 0; i < 520; i++) world.files.set('login-attempts.json', { ...(world.files.get('login-attempts.json') as object), [`k${i}`]: { n: 1, first: Date.now() - i } });
    await recordAttempt(from('1.2.3.4'), false);
    expect(Object.keys(world.files.get('login-attempts.json') as object).length).toBeLessThanOrEqual(500);
    world.files.set('login-attempts.json', { junk: null, worse: 'text' });
    expect(await lockedFor(from('1.2.3.4'))).toBe(0);
    await recordAttempt(from('1.2.3.4'), false);
  });
});

describe('session expiry alert', () => {
  it('alerts once per expiry, however many times the cron sees it', async () => {
    expect(await alertIfSessionExpired(true)).toBe(true);
    expect(await alertIfSessionExpired(true)).toBe(false);
    expect(await alertIfSessionExpired(true)).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe('Riot sign-in expired');
  });

  it('re-arms once the session works again, and says nothing while it works', async () => {
    expect(await alertIfSessionExpired(false)).toBe(false);
    await alertIfSessionExpired(true);
    await alertIfSessionExpired(false);
    expect(await alertIfSessionExpired(true)).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('does not repeat an alert whose push failed', async () => {
    notify.mockRejectedValueOnce(new Error('push service down'));
    expect(await alertIfSessionExpired(true)).toBe(true);
    expect(await alertIfSessionExpired(true)).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe('stored matches are slimmed', () => {
  const fat = () => {
    const m = detailedMatch('m1', [{ win: 'Blue', kills: [{ k: ME, v: 'e1', t: 5 }] }]) as ReturnType<typeof detailedMatch> & Record<string, unknown>;
    m.kills = [{ killer: ME, victim: 'e1', playerLocations: [{ subject: ME }] }];
    const round = m.roundResults[0] as Record<string, unknown>;
    round.plantPlayerLocations = [{ subject: ME }];
    (m.roundResults[0].playerStats[0].kills[0] as Record<string, unknown>).playerLocations = Array.from({ length: 10 }, () => ({ location: { x: 1, y: 2 } }));
    return m;
  };

  it('drops positions and the duplicate kill list at sync, keeping every stat intact', async () => {
    const match = fat();
    const history = serveHistory(['m1']);
    world.handlers.push(url => (url.pathname.startsWith('/match-details/') ? { body: match } : history(url)));
    const stats = await getStats(true, { act: 'all' });
    const stored = JSON.stringify(world.files.get('matches/m1.json'));
    expect(stored).not.toMatch(/playerLocations|plantPlayerLocations|"kills":\[\{"killer":"me-puuid","victim":"e1","playerLocations"/);
    expect(stats.totals).toMatchObject({ matches: 1, firstKills: 1 });
    expect((await getMatch('m1')).rounds[0]).toMatchObject({ kills: 1 });
  });

  it('shrinks an old fat match the first time it is opened, once', async () => {
    storeMatches([fat()]);
    const before = JSON.stringify(world.files.get('matches/m1.json')).length;
    expect((await getMatch('m1')).rounds[0].kills).toBe(1);
    const after = JSON.stringify(world.files.get('matches/m1.json'));
    expect(after.length).toBeLessThan(before);
    expect(after).not.toContain('playerLocations');

    const { fakeStorage } = await import('./test-riot');
    fakeStorage.writeJson.mockClear();
    await getMatch('m1');
    expect(fakeStorage.writeJson.mock.calls.filter(c => c[0] === 'matches/m1.json')).toHaveLength(0);
  });
});
