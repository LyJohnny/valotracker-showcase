import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, detailedMatch, fakeStorage, resetWorld, serveHistory, storeMatches, stubAssets, world, type Handler } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { buildCoach } from './coach';
import { getStats, type Assets, type PeerStats, type RrPoint, type StoredSummary } from './stats';

/* ---------- the pure coach ---------- */

const assets: Assets = {
  map: id => ({ name: id || 'Unknown map', art: null }),
  agent: id => ({ name: id || 'Unknown', icon: null }),
  tier: tier => ({ name: `T${tier}`, icon: null }),
  ladder: () => 0,
  role: () => ({ name: 'Duelist', icon: null }),
  weapon: id => ({ name: id, icon: null, category: id.startsWith('rifle') ? 'Rifle' : 'Sidearm' }),
  act: id => ({ name: `Act ${id}`, start: Number(id.replace(/\D/g, '')) || 0 }),
  actId: null,
};

let n = 0;
const match = (over: Partial<StoredSummary> = {}): StoredSummary => ({
  id: `m${n++}`, at: 1_000_000 - n, mapId: 'Ascent', queueId: 'competitive', agentId: 'Jett', won: true, scoreAlly: 13, scoreEnemy: 7,
  kills: 20, deaths: 15, assists: 5, score: 4400, rounds: 20, damage: 3000, head: 20, body: 70, leg: 10, kast: 72, lite: true, ...over,
});
const many = (count: number, over: Partial<StoredSummary>) => Array.from({ length: count }, () => match(over));
const rrOf = (deltas: number[]): RrPoint[] => deltas.map((delta, i) => ({ id: `r${i}`, at: 10_000 - i, delta, tier: 15, mapId: '' }));
const coach = (over: Partial<Parameters<typeof buildCoach>[0]> = {}) =>
  buildCoach({ summaries: [], rr: [], seasons: {}, rank: { tier: 15, rr: 40 }, assets, ...over });

beforeEach(() => { n = 0; });

describe('MMR read', () => {
  it('reads MMR above rank when wins earn more than losses cost', () => {
    const { mmr } = coach({ rr: rrOf([20, -12, 20, -12, 20, -12, 20, -12]) });
    expect(mmr).toMatchObject({ games: 8, wins: 4, losses: 4, avgWin: 20, avgLoss: 12, verdict: 'above', winRate: 50, perGame: 4 });
    // 12 / (20 + 12): the win rate that holds rank.
    expect(mmr.breakEven).toBe(38);
    // 60 RR to go at +4 a game.
    expect(mmr.toNext).toBe(15);
  });

  it('reads MMR below rank the other way round, and gives no games-to-rank-up while losing RR', () => {
    const { mmr } = coach({ rr: rrOf([12, -20, 12, -20, 12, -20]) });
    expect(mmr.verdict).toBe('below');
    expect(mmr.perGame).toBeLessThan(0);
    expect(mmr.toNext).toBeNull();
  });

  it('calls a small gap even', () => {
    expect(coach({ rr: rrOf([16, -17, 15, -16, 17, -18]) }).mmr.verdict).toBe('even');
  });

  it('gives no verdict until there are enough wins and losses', () => {
    const { mmr } = coach({ rr: rrOf([20, 20, 20, -12, -12]) });
    expect(mmr).toMatchObject({ verdict: null, breakEven: null, perGame: null, toNext: null, avgWin: 20 });
  });

  it('leaves out placements, and draws the stored match says were draws', () => {
    const rr = [...rrOf([20, -12, 20, -12, 20, -12]), { id: 'placement', at: 20_000, delta: 0, tier: 15, mapId: '' }, { id: 'draw', at: 20_001, delta: 5, tier: 15, mapId: '' }];
    const { mmr } = coach({ rr, summaries: [match({ id: 'draw', won: null })] });
    expect(mmr).toMatchObject({ games: 6, avgWin: 20 });
  });

  it('only reads the 30 most recent moves', () => {
    // 40 old games of big gains, then 30 even recent ones: only the recent ones count.
    const recent = rrOf(Array.from({ length: 30 }, (_, i) => (i % 2 ? -15 : 15)));
    const old = Array.from({ length: 40 }, (_, i) => ({ id: `old${i}`, at: i, delta: 30, tier: 15, mapId: '' }));
    expect(coach({ rr: [...old, ...recent] }).mmr).toMatchObject({ games: 30, avgWin: 15, verdict: 'even' });
  });

  it('gives no games-to-rank-up from Immortal, where ranks aren\'t 100 RR apart', () => {
    expect(coach({ rr: rrOf([20, -12, 20, -12, 20, -12]), rank: { tier: 24, rr: 150 } }).mmr.toNext).toBeNull();
  });

  it('reads the lobby rank against your own', () => {
    const { mmr } = coach({ summaries: many(4, { lobby: 17, tier: 15 }) });
    expect(mmr.lobby).toEqual({ tierName: 'T17', icon: null, games: 4, vsRank: 2 });
  });

  it('has no lobby read when no stored match carries one', () => {
    expect(coach({ summaries: many(4, {}) }).mmr.lobby).toBeNull();
  });
});

describe('agents and maps', () => {
  it('pulls short streaks toward your usual win rate before ranking agents', () => {
    const summaries = [
      ...many(3, { agentId: 'Lucky', won: true }),                          // 3-0: 100%
      ...many(12, { agentId: 'Solid', won: true }), ...many(2, { agentId: 'Solid', won: false }), // 12-2: 86%
      ...many(4, { agentId: 'Bad', won: true }), ...many(10, { agentId: 'Bad', won: false }),
      ...many(2, { agentId: 'Tiny', won: true }),
    ];
    const { focusAgents, dropAgents } = coach({ summaries });
    expect(focusAgents.map(a => a.name)).toEqual(['Solid', 'Lucky']);
    expect(dropAgents.map(a => a.name)).toEqual(['Bad']);
    // Under three games says nothing either way.
    expect([...focusAgents, ...dropAgents].some(a => a.name === 'Tiny')).toBe(false);
  });

  it('suggests nothing with under ten decided ranked games', () => {
    expect(coach({ summaries: many(9, { agentId: 'Jett' }) }).focusAgents).toEqual([]);
  });

  it('ignores other playlists', () => {
    const summaries = [...many(12, { agentId: 'Jett', queueId: 'deathmatch' }), ...many(2, { agentId: 'Sage' })];
    expect(coach({ summaries }).sample.matches).toBe(2);
  });

  it('counts a map once whether it was stored by uuid or by asset path', () => {
    const named: Assets = { ...assets, map: id => ({ name: id.includes('Ascent') || id === 'ascent-uuid' ? 'Ascent' : id, art: null }) };
    const summaries = [...many(2, { mapId: '/Game/Maps/Ascent/Ascent' }), ...many(2, { mapId: 'ascent-uuid', won: false })];
    expect(coach({ summaries, assets: named }).maps).toEqual([expect.objectContaining({ name: 'Ascent', games: 4, winRate: 50 })]);
  });

  it('orders maps best first with the agent that did best on each', () => {
    const summaries = [
      ...many(3, { mapId: 'Bind', agentId: 'Sova', won: true }), ...many(2, { mapId: 'Bind', agentId: 'Jett', won: false }),
      ...many(1, { mapId: 'Bind', agentId: 'Once', won: true }),
      ...many(1, { mapId: 'Lotus', won: true }), ...many(3, { mapId: 'Lotus', won: false }),
      ...many(1, { mapId: 'Pearl' }),
    ];
    const { maps } = coach({ summaries });
    expect(maps.map(m => [m.name, m.winRate])).toEqual([['Bind', 67], ['Lotus', 25]]);
    // One game on an agent isn't a pick; two is.
    expect(maps[0].best?.name).toBe('Sova');
  });
});

describe('guns', () => {
  const detailed = (guns: StoredSummary['guns']) => match({ lite: undefined, guns });

  it('compares guns of one class and calls out a clear winner', () => {
    const { guns, gunPicks } = coach({ summaries: [detailed({ 'rifle-vandal': [40, 36, 24, 20], 'rifle-phantom': [20, 12, 9, 14], classic: [12, 3, 4, 10] })] });
    expect(guns.map(g => g.name)).toEqual(['rifle-vandal', 'rifle-phantom', 'classic']);
    expect(guns[0]).toMatchObject({ kpr: 0.9, roundWin: 60, survival: 50 });
    expect(gunPicks).toEqual(['rifle-vandal over rifle-phantom: 0.90 vs 0.60 kills a round, 60% vs 45% of rounds won']);
  });

  it('makes no call on a close race or too few rounds', () => {
    const close = coach({ summaries: [detailed({ 'rifle-vandal': [40, 30, 20, 20], 'rifle-phantom': [40, 28, 20, 20] })] });
    expect(close.gunPicks).toEqual([]);
    const thin = coach({ summaries: [detailed({ 'rifle-vandal': [40, 36, 24, 20], 'rifle-phantom': [14, 2, 1, 14], ghost: [9, 9, 9, 0] })] });
    expect(thin.gunPicks).toEqual([]);
    expect(thin.guns.some(g => g.name === 'ghost')).toBe(false);
  });

  it('ignores a malformed gun record', () => {
    expect(coach({ summaries: [detailed({ 'rifle-vandal': null as never, 'rifle-phantom': [12, 6, 6, 6] })] }).guns.map(g => g.name)).toEqual(['rifle-phantom']);
  });
});

describe('strengths and fixes', () => {
  const peers: PeerStats = { acs: 200, kpr: 0.7, dpr: 0.7, adr: 130, hs: 18, fk: 0.1, fd: 0.1, kast: 70 };
  // You: K/D 1.0 like the lobby, 25% headshots, first death in 20% of rounds with 5% first kills.
  const you = (over: Partial<StoredSummary> = {}) => match({ lite: undefined, kills: 14, deaths: 14, damage: 2600, head: 25, body: 65, leg: 10, fk: 1, fd: 4, kast: 70, peers, ...over });

  it('compares you to the other players in your lobbies', () => {
    const { strengths, fixes } = coach({ summaries: many(5, {}).map(() => you()) });
    expect(strengths.map(s => s.title)).toEqual(['Sharp aim']);
    expect(fixes.map(s => s.title)).toEqual(['You die first too often']);
    expect(fixes[0].detail).toBe('First to die in 20% of rounds (lobby 10%), with 5% first kills.');
  });

  it('needs five matches with lobby numbers before comparing', () => {
    const { strengths, fixes } = coach({ summaries: many(4, {}).map(() => you()) });
    expect([...strengths, ...fixes]).toEqual([]);
  });

  it('flags a weak side and poor pistol rounds', () => {
    const rounds = many(4, {}).map(() => match({ lite: undefined, sides: { atk: [4, 12], def: [8, 12] }, pistol: [1, 3] }));
    const titles = coach({ summaries: rounds }).fixes.map(f => f.title);
    expect(titles).toEqual(expect.arrayContaining(['Weaker on attack', 'Pistol rounds']));
  });

  it('keeps quiet about sides and pistols on a small sample', () => {
    const rounds = many(3, {}).map(() => match({ lite: undefined, sides: { atk: [4, 12], def: [8, 12] }, pistol: [1, 3] }));
    expect(coach({ summaries: rounds }).fixes).toEqual([]);
  });
});

it('lists every act oldest first with its final and peak rank', () => {
  const { acts } = coach({ seasons: { a2: { tier: 16, rr: 0, wins: 5, games: 9, top: 17 }, a1: { tier: 12, rr: 0, wins: 3, games: 8, top: 12 } } });
  expect(acts.map(a => [a.name, a.tierName, a.peakName])).toEqual([['Act a1', 'T12', 'T12'], ['Act a2', 'T16', 'T17']]);
});

/* ---------- what the sync stores for it ---------- */

describe('stored match fields', () => {
  beforeEach(() => {
    resetWorld();
    stubAssets({});
    fakeStorage.readJson.mockClear();
  });

  it('records sides, pistol rounds, guns held and the lobby from the rounds', async () => {
    storeMatches([detailedMatch('m1', [
      // We (Blue) win round 1 on attack, with a kill…
      { win: 'Blue', role: 'Attacker', kills: [{ k: ME, v: 'e1', t: 1 }], guns: { [ME]: 'VANDAL-ID', e1: 'CLASSIC' } },
      // …and lose round 2 on defense, dying.
      { win: 'Red', role: 'Attacker', kills: [{ k: 'e1', v: ME, t: 1 }], guns: { [ME]: 'VANDAL-ID' } },
    ], { tiers: { m1: 12, m2: 14, e1: 16, e2: 18, e3: 0 } })]);
    await getStats();
    const s = (world.files.get('matches/summaries.json') as Record<string, StoredSummary>).m1;
    expect(s.sides).toEqual({ atk: [1, 1], def: [0, 1] });
    expect(s.pistol).toEqual([1, 1]);
    expect(s.guns).toEqual({ 'vandal-id': [2, 1, 1, 1] });
    // The unranked player is left out of the average: (12 + 14 + 16 + 18) / 4.
    expect(s.lobby).toBe(15);
    // e1 died first in round 1 and killed first in round 2: 0.5 a round each, over five other players.
    expect(s.peers).toMatchObject({ kpr: 0, fk: 0.1, fd: 0.1 });
  });

  it('counts no pistol rounds outside standard matches', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue', role: 'Attacker' }], { queue: 'swiftplay' })]);
    await getStats();
    expect((world.files.get('matches/summaries.json') as Record<string, StoredSummary>).m1.pistol).toBeUndefined();
  });
});

describe('RR record', () => {
  const update = (id: string, at: number, delta: number) => ({ MatchID: id, MatchStartTime: at, RankedRatingEarned: delta, TierAfterUpdate: 15, MapID: '' });
  let pages: Record<number, unknown[] | 'fail'> = {};
  const updates: Handler = url => {
    if (!url.pathname.endsWith('/competitiveupdates')) return null;
    const page = pages[Number(url.searchParams.get('startIndex'))] ?? [];
    return page === 'fail' ? { status: 500, body: {} } : { body: { Matches: page } };
  };
  const synced = () => world.files.get('stats-sync.json') as { rr: RrPoint[]; rrDeep?: boolean };

  beforeEach(() => {
    resetWorld();
    stubAssets({});
    pages = {};
    world.handlers.push(updates, serveHistory([]));
  });

  it('keeps ranked results across syncs instead of only Riot\'s newest page, each once', async () => {
    pages[0] = [update('b', 2e12, -10), update('a', 1e12, 15)];
    await getStats(true);
    pages[0] = [update('c', 3e12, 20), update('b', 2e12, -10)];
    await getStats(true);
    await getStats(true);
    expect(synced().rr.map(p => p.id)).toEqual(['c', 'b', 'a']);
  });

  it('reads Riot\'s older ranked results once when the first page is full', async () => {
    pages[0] = Array.from({ length: 20 }, (_, i) => update(`p${i}`, 5e12 - i, 10));
    pages[20] = [update('older', 1e12, -12)];
    await getStats(true);
    expect(synced().rr).toHaveLength(21);
    expect(synced().rrDeep).toBe(true);
    world.calls = [];
    await getStats(true);
    expect(callsTo('startIndex=20')).toEqual([]);
  });

  it('tries the older results again when a page failed', async () => {
    pages[0] = Array.from({ length: 20 }, (_, i) => update(`p${i}`, 5e12 - i, 10));
    pages[20] = 'fail';
    await getStats(true);
    expect(synced().rrDeep).toBe(false);
    pages[20] = [];
    world.calls = [];
    await getStats(true);
    expect(callsTo('competitiveupdates?startIndex=20')).toHaveLength(1);
    expect(synced().rrDeep).toBe(true);
  });

  it('keeps what it had when Riot\'s ranked results fail to load', async () => {
    pages[0] = [update('a', 1e12, 15)];
    await getStats(true);
    pages[0] = 'fail';
    await getStats(true);
    expect(synced().rr.map(p => p.id)).toEqual(['a']);
  });
});
