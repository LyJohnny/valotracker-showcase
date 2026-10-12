import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, detailedMatch, rawMatch, resetWorld, stubAssets, world, type Handler } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getMatch, getStats, importHistory } from './stats';

const ids = (n: number, p = 'h') => Array.from({ length: n }, (_, i) => `${p}${String(i).padStart(4, '0')}`);
const index = () => (world.files.get('matches/index.json') as { ids: string[] } | undefined)?.ids ?? [];
const summaries = () => (world.files.get('matches/summaries.json') ?? {}) as Record<string, { noRaw?: boolean; lite?: boolean; v?: number; unreadable?: boolean }>;
const state = () => world.files.get('stats-sync.json') as { deep?: { cursor: number; done: boolean }; historyTotal?: number; failed?: Record<string, number> };

/** Riot's history as a list that can change between calls; each match-details call costs `cost` ms. */
function riot(history: string[], opts: { broken?: Record<string, number>; cost?: number; pageCost?: number; onDetail?: (id: string) => void } = {}): Handler {
  return url => {
    if (url.pathname.startsWith('/match-history/')) {
      const start = Number(url.searchParams.get('startIndex'));
      if (opts.pageCost) vi.setSystemTime(Date.now() + opts.pageCost);
      return { body: { Total: history.length, History: history.slice(start, start + 20).map(MatchID => ({ MatchID })) } };
    }
    if (url.pathname.startsWith('/match-details/')) {
      const id = url.pathname.split('/').pop()!;
      if (opts.cost) vi.setSystemTime(Date.now() + opts.cost);
      opts.onDetail?.(id);
      if (opts.broken?.[id]) return { status: opts.broken[id], body: {} };
      return history.includes(id) ? { body: rawMatch(id, 10_000_000 - history.indexOf(id)) } : null;
    }
    return null;
  };
}

beforeEach(() => {
  resetWorld();
  stubAssets();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('importHistory', () => {
  it('imports the whole history, summarized but not stored, and records how long it is', async () => {
    world.handlers.push(riot(ids(45)));
    expect(await importHistory(60_000)).toEqual({ added: 45, imported: 45, total: 45, done: true, rateLimited: false });
    expect(index()).toHaveLength(45);
    expect(Object.values(summaries()).every(s => s.noRaw && !s.unreadable)).toBe(true);
    expect([...world.files.keys()].filter(k => /^matches\/h\d+\.json$/.test(k))).toEqual([]);
    expect(state()).toMatchObject({ historyTotal: 45, deep: { cursor: 45, done: true } });
  });

  it('asks Riot for nothing once done, and nothing for matches it already has', async () => {
    const history = ids(30);
    world.handlers.push(riot(history));
    world.files.set('matches/index.json', { ids: ['h0000', 'h0001'], updatedAt: 1 });
    world.files.set('matches/summaries.json', { h0000: { v: 4, at: 1 }, h0001: { v: 4, at: 1 } });
    await importHistory(60_000);
    expect(callsTo('/match-details/')).toHaveLength(28);
    // Two pages for 30 matches: a short page is the end, with no empty page asked for after it.
    expect(callsTo('/match-history/')).toHaveLength(2);
    world.calls = [];
    expect(await importHistory(60_000)).toMatchObject({ added: 0, done: true });
    expect(world.calls).toHaveLength(0);
  });

  it('stops when its time is up and carries on from there next run, losing nothing', async () => {
    world.handlers.push(riot(ids(100), { cost: 1000 }));
    const first = await importHistory(10_000);
    expect(first.done).toBe(false);
    expect(first.added).toBeGreaterThan(0);
    expect(first.added).toBeLessThan(100);
    let runs = 1;
    while (!(await importHistory(10_000)).done) runs += 1;
    expect(runs).toBeGreaterThan(3);
    expect(new Set(index()).size).toBe(100);
    // Nothing fetched twice: a page is only passed once all of it is handled.
    expect(callsTo('/match-details/')).toHaveLength(100);
  });

  it('pauses on a rate limit without counting it against the match, then finishes', async () => {
    const broken: Record<string, number> = { h0025: 429 };
    world.handlers.push(riot(ids(40), { broken }));
    const first = await importHistory(60_000);
    expect(first).toMatchObject({ rateLimited: true, done: false });
    expect(state().failed ?? {}).toEqual({});
    expect(state().deep?.cursor).toBe(20);
    delete broken.h0025;
    expect(await importHistory(60_000)).toMatchObject({ done: true, imported: 40 });
  });

  it('gives up on a match that keeps failing instead of stalling the import on it', async () => {
    world.handlers.push(riot(ids(25), { broken: { h0003: 500 } }));
    expect(await importHistory(60_000)).toMatchObject({ done: true, imported: 24 });
    expect(state().failed).toEqual({ h0003: 1 });
  });

  it('stops on time even across pages it already has, rather than walking the whole history', async () => {
    const history = ids(120);
    world.files.set('matches/index.json', { ids: history.slice(0, 100), updatedAt: 1 });
    world.files.set('matches/summaries.json', Object.fromEntries(history.slice(0, 100).map(id => [id, { id, v: 4, at: 1 }])));
    world.handlers.push(riot(history, { pageCost: 1000 }));
    expect((await importHistory(2500)).done).toBe(false);
    expect(callsTo('/match-history/').length).toBeLessThanOrEqual(3);
  });

  it('stops retrying a broken match even while its page keeps being revisited', async () => {
    const broken: Record<string, number> = { h0003: 500, h0010: 429 };
    world.handlers.push(riot(ids(20), { broken }));
    for (let i = 0; i < 5; i++) await importHistory(60_000);
    expect(callsTo('/matches/h0003')).toHaveLength(3);
    delete broken.h0010;
    expect(await importHistory(60_000)).toMatchObject({ done: true, imported: 19 });
  });

  it('copes with games played between runs shifting the history along', async () => {
    const history = ids(60);
    world.handlers.push(riot(history, { cost: 1000 }));
    await importHistory(15_000);
    history.unshift(...ids(7, 'new'));
    while (!(await importHistory(15_000)).done);
    // The 60 old ones all arrived; the 7 new ones are the regular sync's to fetch.
    expect(ids(60).every(id => index().includes(id))).toBe(true);
    expect(new Set(index()).size).toBe(index().length);
  });

  it('keeps what a regular sync wrote while it ran', async () => {
    world.handlers.push(riot(ids(5), {
      onDetail: id => {
        if (id !== 'h0002') return;
        world.files.set('matches/index.json', { ids: ['synced'], updatedAt: 2 });
        world.files.set('matches/summaries.json', { synced: { id: 'synced', v: 4, at: 5 } });
      },
    }));
    await importHistory(60_000);
    expect(index()).toContain('synced');
    expect(index()).toHaveLength(6);
  });

  it('replaces an archive entry with the full match, and keeps imported matches through a summary version bump', async () => {
    world.files.set('matches/index.json', { ids: ['h0001'], updatedAt: 1 });
    world.files.set('matches/summaries.json', { h0001: { id: 'h0001', v: 4, lite: true, at: 1 } });
    world.handlers.push(riot(ids(3)));
    await importHistory(60_000);
    expect(summaries().h0001).toMatchObject({ noRaw: true });
    expect(summaries().h0001.lite).toBeUndefined();

    const stored = summaries();
    for (const s of Object.values(stored)) s.v = 1;
    world.files.set('matches/summaries.json', stored);
    world.files.set('stats-sync.json', { ...state(), puuid: ME, lastSync: Date.now() + 1e9 });
    expect((await getStats(false, { act: 'all', queue: 'all' })).totals.matches).toBe(3);
    expect(Object.values(summaries()).some(s => s.unreadable)).toBe(false);
  });

  it('shows import progress on the overview, and opens an imported match from Riot', async () => {
    world.handlers.push(riot(ids(3)));
    await importHistory(60_000);
    world.files.set('stats-sync.json', { ...state(), puuid: ME, lastSync: Date.now() + 1e9 });
    expect((await getStats(false, { act: 'all', queue: 'all' })).history).toEqual({ total: 3, imported: 3, done: true });
    expect((await getMatch('h0001')).id).toBe('h0001');
    expect(world.files.has('matches/h0001.json')).toBe(true);
  });

  it('surfaces a failure to reach Riot before anything was read', async () => {
    const { fakeShop } = await import('./test-riot');
    fakeShop.riotContext.mockRejectedValueOnce(new Error('No Riot session'));
    await expect(importHistory(60_000)).rejects.toThrow('No Riot session');
    expect(world.files.size).toBe(0);
  });
});

describe('the regular sync', () => {
  it('reports that Riot has more than its own walk covers, and keeps what an import wrote meanwhile', async () => {
    const history = ids(250);
    let writtenDuring = false;
    world.handlers.push(riot(history, {
      onDetail: () => {
        if (writtenDuring) return;
        writtenDuring = true;
        world.files.set('matches/index.json', { ids: ['imported'], updatedAt: 1 });
        world.files.set('matches/summaries.json', { imported: { ...detailedMatch('x', []), id: 'imported', v: 4, at: 1, noRaw: true } });
      },
    }));
    const stats = await getStats(true, { act: 'all', queue: 'all' });
    expect(stats.history?.total).toBe(250);
    expect(index()).toContain('imported');
  });
});
