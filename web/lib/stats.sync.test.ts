import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, rawMatch, resetWorld, serveHistory, stubAssets, world } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getStats, syncStats } from './stats';

const ids = (n: number, prefix = 'm') => Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`);
const index = () => (world.files.get('matches/index.json') as { ids: string[] } | undefined)?.ids ?? [];
const state = () => world.files.get('stats-sync.json') as { failed?: Record<string, number>; caughtUp?: boolean };

beforeEach(() => {
  resetWorld();
  stubAssets();
});

describe('stats sync', () => {
  it('stores new matches newest first', async () => {
    world.handlers.push(serveHistory(ids(3)));
    const stats = await getStats(true);
    expect(index()).toEqual(['m000', 'm001', 'm002']);
    expect(stats.recent.map(m => m.id)).toEqual(['m000', 'm001', 'm002']);
    expect(stats.recent[0]).toMatchObject({ won: true, kills: 20, acs: 250 });
  });

  it('never re-fetches a stored match', async () => {
    world.handlers.push(serveHistory(ids(3)));
    await getStats(true);
    const before = callsTo('/match-details/').length;
    await getStats(true);
    expect(before).toBe(3);
    expect(callsTo('/match-details/').length).toBe(3);
  });

  it('reaches matches older than the first history page', async () => {
    // 25 matches: the cap leaves 15 behind on the first sync, and 5 of those sit on page two.
    world.handlers.push(serveHistory(ids(25)));
    await getStats(true);
    await getStats(true);
    await getStats(true);
    expect(index()).toHaveLength(25);
    expect(index()).toContain('m024');
  });

  it('caps the details pulled per sync', async () => {
    world.handlers.push(serveHistory(ids(60)));
    await getStats(true);
    expect(callsTo('/match-details/')).toHaveLength(10);
    expect(index()).toEqual(ids(10));

    world.calls = [];
    expect(await syncStats(25)).toMatchObject({ added: 25, stored: 35, caughtUp: false });
    expect(callsTo('/match-details/')).toHaveLength(25);
  });

  it('totals and breakdowns cover the whole history', async () => {
    world.handlers.push(serveHistory(ids(45)));
    await syncStats(100);
    const stats = await getStats();
    expect(stats.totals.matches).toBe(45);
    expect(stats.byMap.reduce((n, m) => n + m.games, 0)).toBe(45);
    expect(stats.byAgent.reduce((n, a) => n + a.games, 0)).toBe(45);
  });

  it('stops walking at the history depth limit', async () => {
    world.handlers.push(serveHistory(ids(400)));
    await syncStats(1000);
    expect(callsTo('/match-history/')).toHaveLength(5);
    expect(index()).toHaveLength(100);
  });

  it('reads one history page when Total says there is no more', async () => {
    world.handlers.push(serveHistory(ids(20)));
    await syncStats(25);
    expect(callsTo('/match-history/')).toHaveLength(1);
    expect(state().caughtUp).toBe(true);
  });

  it('reads a second page at 21 matches', async () => {
    world.handlers.push(serveHistory(ids(21)));
    await syncStats(25);
    expect(callsTo('/match-history/')).toHaveLength(2);
    expect(index()).toHaveLength(21);
  });

  it('only reads the first page once caught up, but goes deeper when that page is all new', async () => {
    const history = ids(45);
    world.handlers.push(url => serveHistory(history)(url));
    await syncStats(100);
    expect(state().caughtUp).toBe(true);

    world.calls = [];
    history.unshift('new-1');
    await syncStats(100);
    expect(callsTo('/match-history/')).toHaveLength(1);
    expect(index()).toContain('new-1');

    // 25 games since the last sync: page one has nothing known, so the walk continues.
    world.calls = [];
    history.unshift(...ids(25, 'binge'));
    await syncStats(100);
    expect(callsTo('/match-history/')).toHaveLength(2);
    expect(index()).toHaveLength(45 + 1 + 25);
  });

  it('gives up on a match whose details keep failing, and does not let it starve the others', async () => {
    const broken = ids(10, 'broken');
    const good = ids(5, 'good');
    world.handlers.push(serveHistory([...broken, ...good], Object.fromEntries(broken.map(id => [id, 404]))));

    await getStats(true);
    expect(index()).toEqual([]);
    await getStats(true);
    expect(index().sort()).toEqual(good);

    await getStats(true);
    await getStats(true);
    expect(Object.values(state().failed ?? {})).toEqual(broken.map(() => 3));
    expect(state().caughtUp).toBe(true);

    // Settled: a further sync asks Riot for no match details at all.
    world.calls = [];
    await getStats(true);
    expect(callsTo('/match-details/')).toHaveLength(0);
  });

  it('forgets a failure once the match finally downloads', async () => {
    const broken: Record<string, number> = { m001: 500 };
    world.handlers.push(url => serveHistory(ids(3), broken)(url));
    await getStats(true);
    expect(state().failed).toEqual({ m001: 1 });
    delete broken.m001;
    await getStats(true);
    expect(index()).toHaveLength(3);
    expect(state().failed).toEqual({});
  });

  it('does not count a rate limit as a failed match', async () => {
    world.handlers.push(serveHistory(ids(5), { m001: 429 }));
    await getStats(true);
    expect(index()).toEqual(['m000']);
    expect(callsTo('/match-details/')).toHaveLength(2);
    expect(state().failed).toEqual({});
    expect(state().caughtUp).toBe(false);
  });

  it('keeps what it stored when a deeper history page fails', async () => {
    const history = serveHistory(ids(30));
    world.handlers.push(url => (url.searchParams.get('startIndex') === '20' ? { status: 500, body: {} } : history(url)));
    expect(await syncStats(100)).toMatchObject({ added: 20, caughtUp: false });
  });

  it('fails the sync when the first history page fails, writing nothing', async () => {
    world.handlers.push(url => (url.pathname.startsWith('/match-history/') ? { status: 500, body: {} } : null));
    await expect(syncStats(10)).rejects.toThrow('Match history failed');
    expect(world.files.size).toBe(0);
  });

  it('ignores blank ids and ids repeated across pages', async () => {
    const page = (start: number) => (start === 0 ? [...ids(19), ''] : ['m018', 'm019']);
    const details = serveHistory(ids(20));
    world.handlers.push(url =>
      url.pathname.startsWith('/match-history/')
        ? { body: { Total: 40, History: page(Number(url.searchParams.get('startIndex'))).map(MatchID => ({ MatchID })) } }
        : details(url),
    );
    await syncStats(100);
    expect(index()).toEqual(ids(20));
  });

  it('shares one sync between simultaneous callers', async () => {
    world.handlers.push(serveHistory(ids(4)));
    await Promise.all([getStats(true), getStats(true), syncStats(10)]);
    expect(callsTo('/match-details/')).toHaveLength(4);
  });

  it('upgrades sync state stored before failed/caughtUp existed', async () => {
    world.files.set('matches/index.json', { ids: ['m000'], updatedAt: 1 });
    world.files.set('matches/m000.json', rawMatch('m000', 1_000_000));
    world.files.set('stats-sync.json', { lastSync: 0, puuid: ME, rank: { tier: 15, rr: 40, wins: 1, games: 2 }, rr: [] });
    world.handlers.push(serveHistory(ids(25)));
    expect(await syncStats(100)).toEqual({ added: 24, stored: 25, caughtUp: true });
  });
});
