import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, detailedMatch, resetWorld, serveHistory, storeMatches, world } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getStats } from './stats';

const THEM = '22222222-2222-4222-8222-222222222222';
/** One record in the shape Henrik documents for stored matches. */
const archived = (id: string, over: Record<string, unknown> = {}) => ({
  meta: { id, map: { id: 'map-uuid', name: 'Ascent' }, mode: 'Competitive', started_at: '2026-03-01T12:00:00Z', season: { id: 'act-old', short: 'V26A2' }, region: 'na' },
  stats: { puuid: ME, team: 'Blue', tier: 14, score: 4400, kills: 20, deaths: 10, assists: 5, character: { id: 'agent-0', name: 'Jett' }, shots: { head: 10, body: 30, leg: 0 }, damage: { made: 3000, received: 2000 } },
  teams: { red: 7, blue: 13 },
  ...over,
});

let archive: { status: number; data: unknown };
let archiveCalls: string[];

beforeEach(() => {
  resetWorld();
  archive = { status: 200, data: [] };
  archiveCalls = [];
  vi.stubEnv('HENRIK_API_KEY', 'key-123');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('https://api.henrikdev.xyz/')) {
      archiveCalls.push(`${url} auth=${(init?.headers as Record<string, string>)?.Authorization}`);
      return { ok: archive.status < 400, status: archive.status, json: async () => ({ status: archive.status, data: archive.data }) };
    }
    const seasons = [{ uuid: 'act-now', type: 'EAresSeasonType::Act', displayName: 'ACT V', title: 'V26 // ACT V', parentUuid: null, startTime: '2000-01-01T00:00:00Z', endTime: '2999-01-01T00:00:00Z' }];
    return { ok: true, status: 200, json: async () => ({ data: new URL(url).pathname === '/v1/seasons' ? seasons : [] }) };
  }));
});
afterEach(() => vi.unstubAllEnvs());

/** A forced sync with one full match from this act already stored. */
async function syncWith(data: unknown, status = 200) {
  archive = { status, data };
  if (!world.files.has('matches/index.json')) storeMatches([detailedMatch('now1', [{ win: 'Blue', kills: [{ k: ME, v: 'e1', t: 1 }] }], { at: Date.parse('2026-09-01T00:00:00Z') })], { lastSync: 0 });
  if (world.handlers.length === 0) world.handlers.push(serveHistory(['now1']));
  return getStats(true, { act: 'all' });
}

describe('community archive', () => {
  it('makes All acts cover matches Riot no longer serves, while the current act stays as it was', async () => {
    const all = await syncWith([archived('old1'), archived('old2', { teams: { red: 13, blue: 5 } })]);
    expect(all.totals).toMatchObject({ matches: 3, wins: 2, losses: 1, kills: 40, deaths: 20, detailed: 1 });
    // 3000 damage over 20 rounds and over 18, plus a 1-round match with none.
    expect(all.totals.adr).toBe(Math.round(6000 / 39));
    expect(all.acts.map(a => [a.id, a.games])).toEqual([['act-now', 1], ['act-old', 2]]);
    expect(all.recent.map(m => [m.id, m.lite])).toEqual([['now1', false], ['old1', true], ['old2', true]]);
    expect((await getStats()).totals.matches).toBe(1);

    expect(archiveCalls).toEqual([`https://api.henrikdev.xyz/valorant/v1/by-puuid/stored-matches/na/${ME}?mode=competitive auth=key-123`].map(u => u.replace('?mode=competitive', '')));
  });

  it('counts first bloods, MVPs and the like only over matches with round data', async () => {
    const all = await syncWith([archived('old1')]);
    expect(all.totals).toMatchObject({ matches: 2, detailed: 1, firstKills: 1, mvps: 1 });
    expect(all.recent[1]).toMatchObject({ place: null, multi: 0, highKast: false, acs: 220, hs: 25 });
  });

  it('never lets the archive replace a match held in full, and upgrades its own entry when Riot serves the match', async () => {
    await syncWith([archived('now1', { stats: { team: 'Blue', kills: 99 } }), archived('old1')]);
    const summaries = () => world.files.get('matches/summaries.json') as Record<string, { lite?: boolean; kills: number; fk?: number }>;
    expect(summaries().now1).toMatchObject({ kills: 0, fk: 1 });
    expect(summaries().old1.lite).toBe(true);

    // Riot turns out to still have old1: the next sync swaps the totals for the real match.
    world.handlers = [serveHistory(['now1', 'old1'])];
    await getStats(true);
    expect(summaries().old1.lite).toBeUndefined();
    expect((world.files.get('matches/index.json') as { ids: string[] }).ids.filter(id => id === 'old1')).toHaveLength(1);
  });

  it.each([
    ['no id', archived('x', { meta: { started_at: '2026-03-01T12:00:00Z' } })],
    ['a path for an id', archived('../../session')],
    ['no start time', archived('x', { meta: { id: 'x' } })],
    ['no rounds', archived('x', { teams: { red: 0, blue: 0 } })],
    ['no stats', archived('x', { stats: null })],
    ['not an object', 'nonsense'],
  ])('skips a record with %s', async (_label, bad) => {
    expect((await syncWith([bad, archived('ok1')])).totals.matches).toBe(2);
  });

  it('reads a score given per round as well as one given for the match', async () => {
    const all = await syncWith([archived('total'), archived('perRound', { stats: { ...archived('x').stats, score: 220 } })]);
    expect(all.recent.slice(1).map(m => m.acs)).toEqual([220, 220]);
  });

  it('calls a drawn match a draw, and maps mode names to queue ids', async () => {
    const all = await getStatsWith([archived('draw', { teams: { red: 12, blue: 12 } }), archived('tdm', { meta: { ...archived('x').meta, id: 'tdm', mode: 'Team Deathmatch' } })]);
    expect(all.recent.find(m => m.id === 'draw')?.won).toBeNull();
    expect(all.queues.map(q => q.id).sort()).toEqual(['competitive', 'hurm']);
    async function getStatsWith(data: unknown[]) {
      await syncWith(data);
      return getStats(false, { act: 'all', queue: 'all' });
    }
  });

  it('asks the archive once a day, not on every sync', async () => {
    await syncWith([archived('old1')]);
    await getStats(true);
    expect(archiveCalls).toHaveLength(1);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 24 * 3600_000 + 1000);
    await getStats(true);
    vi.useRealTimers();
    expect(archiveCalls).toHaveLength(2);
    expect((await getStats(false, { act: 'all' })).totals.matches).toBe(2);
  });

  it.each([[429], [500]])('tries again on the next sync after an HTTP %i, and the stats still load', async status => {
    expect((await syncWith(null, status)).totals.matches).toBe(1);
    await syncWith([archived('old1')]);
    expect(archiveCalls).toHaveLength(2);
  });

  it('survives a malformed body and an unreachable archive', async () => {
    expect((await syncWith({ not: 'a list' })).totals.matches).toBe(1);
    vi.mocked(fetch).mockImplementationOnce(async () => { throw new TypeError('fetch failed'); });
    expect((await getStats(true, { act: 'all' })).totals.matches).toBe(1);
  });

  it('is skipped without a key, and for other players', async () => {
    vi.stubEnv('HENRIK_API_KEY', '');
    await syncWith([archived('old1')]);
    vi.stubEnv('HENRIK_API_KEY', 'key-123');
    world.handlers = [serveHistory(['t1'], {}, THEM)];
    await getStats(true, { who: { puuid: THEM } });
    expect(archiveCalls).toHaveLength(0);
  });

  it('keeps totals-only summaries through a summary version bump instead of writing them off', async () => {
    await syncWith([archived('old1')]);
    const stored = world.files.get('matches/summaries.json') as Record<string, { v: number }>;
    stored.old1.v = 1;
    stored.now1.v = 1;
    expect((await getStats(false, { act: 'all' })).totals).toMatchObject({ matches: 2, kills: 20 });
    expect(callsTo('/match-details/')).toHaveLength(0);
  });

  it('adds up Riot\'s own ranked record across acts', async () => {
    storeMatches([detailedMatch('now1', [{ win: 'Blue' }])], { seasons: { a: { tier: 1, rr: 0, wins: 30, games: 50, top: 1 }, b: { tier: 1, rr: 0, wins: 10, games: 25, top: 1 } } });
    expect((await getStats()).career).toEqual({ games: 75, wins: 40, acts: 2 });
    storeMatches([detailedMatch('now1', [{ win: 'Blue' }])]);
    expect((await getStats()).career).toBeNull();
  });
});
