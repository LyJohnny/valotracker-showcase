import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, detailedMatch, resetWorld, serveHistory, storeMatches, stubAssets, world } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getStats, searchKnownPlayers } from './stats';
import { lookupPlayer } from './profile';

const THEM = '22222222-2222-4222-8222-222222222222';
const seasons = [
  { uuid: 'act-now', type: 'EAresSeasonType::Act', displayName: 'ACT V', title: 'V26 // ACT V', parentUuid: 'ep', startTime: '2000-01-01T00:00:00Z', endTime: '2999-01-01T00:00:00Z' },
  { uuid: 'act-old', type: 'EAresSeasonType::Act', displayName: 'ACT IV', title: null, parentUuid: 'ep', startTime: '1999-01-01T00:00:00Z', endTime: '1999-12-31T00:00:00Z' },
  { uuid: 'ep', type: null, displayName: 'V26', title: null, parentUuid: null, startTime: '1999-01-01T00:00:00Z', endTime: '2999-01-01T00:00:00Z' },
];
const ids = (n: number, prefix = 't') => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

beforeEach(() => {
  resetWorld();
  stubAssets({ '/v1/seasons': seasons });
});
afterEach(() => vi.unstubAllEnvs());

describe("another player's stats", () => {
  it('syncs their matches into their own store, asking Riot about them and not about you', async () => {
    storeMatches([detailedMatch('mine', [{ win: 'Blue' }])]);
    const before = JSON.stringify([...world.files]);
    world.handlers.push(
      url => (url.pathname === '/name-service/v2/players' ? { body: [{ Subject: THEM, GameName: 'Rival', TagLine: 'EUW' }] } : null),
      serveHistory(ids(3), {}, THEM),
    );

    const stats = await getStats(false, { who: { puuid: THEM }, act: 'all' });
    expect(stats.subject).toEqual({ puuid: THEM, name: 'Rival#EUW', self: false });
    expect(stats.totals).toMatchObject({ matches: 3, kills: 60 });
    expect(callsTo(`/match-history/v1/history/${THEM}`)).toHaveLength(1);
    expect(callsTo(`/history/${ME}`)).toHaveLength(0);

    // Their raw matches aren't kept, and nothing of yours was touched.
    expect([...world.files.keys()].filter(k => k.startsWith('matches/t'))).toEqual([]);
    expect(world.files.has(`players/${THEM}/summaries.json`)).toBe(true);
    for (const [k, v] of JSON.parse(before) as [string, unknown][]) expect(world.files.get(k)).toEqual(v);
    expect((await getStats()).subject).toMatchObject({ puuid: ME, self: true });
  });

  it('reuses a match already in storage instead of downloading it again', async () => {
    const shared = detailedMatch('shared', [{ win: 'Blue', kills: [{ k: 'e1', v: ME, t: 1 }] }]);
    storeMatches([shared]);
    world.handlers.push(serveHistory(['shared'], {}, THEM));
    // Seen from e1's side of the same match.
    const stats = await getStats(false, { who: { puuid: 'e1' }, act: 'all' });
    expect(callsTo('/match-details/')).toHaveLength(0);
    expect(stats.totals).toMatchObject({ matches: 1, firstKills: 1, wins: 0 });
  });

  it('only walks two pages of their history, and caps what one visit pulls', async () => {
    world.handlers.push(serveHistory(ids(90), {}, THEM));
    await getStats(false, { who: { puuid: THEM } });
    expect(callsTo('/match-history/')).toHaveLength(1);
    expect(callsTo('/match-details/')).toHaveLength(10);
  });

  it('does not re-sync them within five minutes, and refetches summaries from an older version', async () => {
    world.handlers.push(serveHistory(ids(2), {}, THEM));
    await getStats(false, { who: { puuid: THEM } });
    world.calls = [];
    await getStats(false, { who: { puuid: THEM } });
    expect(world.calls).toHaveLength(0);

    const key = `players/${THEM}/summaries.json`;
    const stored = world.files.get(key) as Record<string, { v: number }>;
    stored.t0.v = 1;
    await getStats(true, { who: { puuid: THEM } });
    expect(callsTo('/match-details/')).toEqual([expect.stringContaining('/t0')]);
    expect((world.files.get(key) as Record<string, { v: number }>).t0.v).toBe(5);
  });

  it("reads a searched player from their own shard", async () => {
    world.handlers.push(serveHistory(ids(1), {}, THEM));
    await getStats(false, { who: { puuid: THEM, region: 'eu' } });
    expect(world.calls.filter(u => u.includes('pvp.net')).every(u => u.includes('.eu.a.pvp.net'))).toBe(true);
  });

  it('surfaces the failure when Riot refuses their history', async () => {
    world.handlers.push(url => (url.pathname.startsWith('/match-history/') ? { status: 403, body: {} } : null));
    await expect(getStats(false, { who: { puuid: THEM } })).rejects.toThrow('Match history failed: HTTP 403');
  });
});

describe('acts', () => {
  const stored = () => storeMatches([
    detailedMatch('n1', [{ win: 'Blue' }], { at: 30 }),
    detailedMatch('n2', [{ win: 'Red' }], { at: 20 }),
    detailedMatch('o1', [{ win: 'Blue' }], { at: 10, season: 'act-old' }),
    detailedMatch('x1', [{ win: 'Blue' }], { at: 5, season: '' }),
  ]);

  it('shows the current act by default and says so', async () => {
    stored();
    const stats = await getStats();
    expect(stats.act).toBe('act-now');
    expect(stats.totals.matches).toBe(2);
    expect(stats.acts).toEqual([
      { id: 'act-now', name: 'V26 // ACT V', games: 2, played: 0, current: true },
      { id: 'act-old', name: 'V26 // ACT IV', games: 1, played: 0, current: false },
    ]);
  });

  it('switches act, covers everything on "all", and ignores an act with no matches', async () => {
    stored();
    expect((await getStats(false, { act: 'act-old' })).recent.map(m => m.id)).toEqual(['o1']);
    expect((await getStats(false, { act: 'all' })).totals.matches).toBe(4);
    expect((await getStats(false, { act: 'act-1999' })).act).toBe('act-now');
  });

  it('falls back to all acts when nothing was played this act', async () => {
    storeMatches([detailedMatch('o1', [{ win: 'Blue' }], { season: 'act-old' })]);
    expect((await getStats()).act).toBe('all');
  });

  it('counts playlists within the chosen act only', async () => {
    storeMatches([detailedMatch('n1', [{ win: 'Blue' }]), detailedMatch('o1', [{ win: 'Blue' }], { season: 'act-old', queue: 'unrated' })]);
    expect((await getStats()).queues.map(q => q.id)).toEqual(['competitive']);
  });
});

describe('player search', () => {
  beforeEach(() => world.files.set('names.json', { a: 'Sova main#NA1', b: 'sovereign#EUW', c: 'Mr Sova#123', d: 'Jett#NA1' }));

  it('finds players from stored matches: exact first, then prefix, then anywhere', async () => {
    expect((await searchKnownPlayers('sov')).map(p => p.name)).toEqual(['Sova main#NA1', 'sovereign#EUW', 'Mr Sova#123']);
    expect((await searchKnownPlayers('MR SOVA#123'))[0]).toEqual({ puuid: 'c', name: 'Mr Sova#123' });
  });

  it.each(['', ' ', 's'])('returns nothing for %j', async q => expect(await searchKnownPlayers(q)).toEqual([]));

  it('caps the results and survives a missing or malformed names file', async () => {
    world.files.set('names.json', Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`p${i}`, `Clone${i}#NA1`])));
    expect(await searchKnownPlayers('clone')).toHaveLength(8);
    world.files.set('names.json', { x: 42, y: null });
    expect(await searchKnownPlayers('anything')).toEqual([]);
    world.files.delete('names.json');
    expect(await searchKnownPlayers('anything')).toEqual([]);
  });

  it('resolves someone you have played with without any outside service', async () => {
    const fetchSpy = vi.mocked(fetch);
    fetchSpy.mockClear();
    expect(await lookupPlayer('sova MAIN#na1')).toEqual({ puuid: 'a', region: null, name: 'Sova main', tag: 'NA1' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('says why a stranger cannot be found when there is no key, and does not match on a partial name', async () => {
    await expect(lookupPlayer('Sova#NA1')).rejects.toMatchObject({ status: 501 });
    // "ett#NA1" is inside "Jett#NA1" — close is not the same player.
    await expect(lookupPlayer('ett#NA1')).rejects.toMatchObject({ status: 501 });
  });
});
