import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, detailedMatch, resetWorld, serveHistory, storeMatches, stubAssets, world } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getStats } from './stats';

const act = (uuid: string, displayName: string, start: string, end: string) => ({ uuid, type: 'EAresSeasonType::Act', displayName, title: `V26 // ${displayName}`, parentUuid: null, startTime: start, endTime: end });
const tier = (n: number, tierName: string) => ({ tier: n, tierName, largeIcon: `${tierName}.png`, smallIcon: null });
const assets = {
  '/v1/seasons': [act('act-now', 'ACT V', '2000-01-01T00:00:00Z', '2999-01-01T00:00:00Z'), act('act-old', 'ACT IV', '1999-01-01T00:00:00Z', '1999-12-31T00:00:00Z'), act('act-ancient', 'ACT I', '1990-01-01T00:00:00Z', '1990-12-31T00:00:00Z')],
  // Before Ascendant existed, tier 21 was Immortal 1. Today 21 is Ascendant 1 and Immortal 1 is 24.
  '/v1/competitivetiers': [
    { uuid: 'old-set', tiers: [tier(15, 'PLATINUM 1'), tier(21, 'IMMORTAL 1')] },
    { uuid: 'new-set', tiers: [tier(15, 'PLATINUM 1'), tier(18, 'DIAMOND 1'), tier(21, 'ASCENDANT 1'), tier(24, 'IMMORTAL 1')] },
  ],
  '/v1/seasons/competitive': [{ seasonUuid: 'act-ancient', competitiveTiersUuid: 'old-set' }, { seasonUuid: 'act-old', competitiveTiersUuid: 'new-set' }, { seasonUuid: 'act-now', competitiveTiersUuid: 'new-set' }],
  '/v1/agents': [
    { uuid: 'agent-0', displayName: 'Jett', displayIconSmall: null, isPlayableCharacter: true, role: { displayName: 'Duelist', displayIcon: 'duelist.png' } },
  ],
};
const mmr = {
  QueueSkills: { competitive: { SeasonalInfoBySeasonID: {
    'act-now': { CompetitiveTier: 15, RankedRating: 40, NumberOfWins: 6, NumberOfGames: 10, WinsByTier: { '15': 6 } },
    'act-old': { CompetitiveTier: 18, RankedRating: 77, NumberOfWins: 30, NumberOfGames: 52, WinsByTier: { '18': 20, '21': 10, '24': 0 } },
    'act-ancient': { CompetitiveTier: 21, RankedRating: 12, NumberOfWins: 9, NumberOfGames: 20 },
    'act-skipped': { CompetitiveTier: 0, NumberOfGames: 0 },
  } } },
};
/** A sync against Riot, so the season summary lands in storage the way it does for real. */
async function synced(matches: ReturnType<typeof detailedMatch>[]) {
  storeMatches(matches, { lastSync: 0 });
  const history = serveHistory(matches.map(m => m.matchInfo.matchId));
  world.handlers.push(url => (url.pathname === `/mmr/v1/players/${ME}` ? { body: mmr } : history(url)));
  await getStats(true);
}

beforeEach(() => {
  resetWorld();
  stubAssets(assets);
});

describe('acts from the season summary', () => {
  it('lists every act played, even ones with no stored matches, and skips acts never played', async () => {
    await synced([detailedMatch('n1', [{ win: 'Blue' }])]);
    expect((await getStats()).acts).toEqual([
      { id: 'act-now', name: 'V26 // ACT V', games: 1, played: 10, current: true },
      { id: 'act-old', name: 'V26 // ACT IV', games: 0, played: 52, current: false },
      { id: 'act-ancient', name: 'V26 // ACT I', games: 0, played: 20, current: false },
    ]);
  });

  it("shows a past act's own rank and record, and says there is nothing to break down", async () => {
    await synced([detailedMatch('n1', [{ win: 'Blue' }])]);
    const past = await getStats(false, { act: 'act-old' });
    expect(past.act).toBe('act-old');
    expect(past.rank).toEqual({ tier: 18, tierName: 'DIAMOND 1', icon: 'DIAMOND 1.png', rr: 77, wins: 30, games: 52 });
    expect([past.detailed, past.totals.matches, past.recent.length]).toEqual([false, 0, 0]);

    const now = await getStats();
    expect([now.rank.tierName, now.detailed]).toEqual(['PLATINUM 1', true]);
    expect((await getStats(false, { act: 'all' })).rank.tierName).toBe('PLATINUM 1');
  });

  it('reads an old act with the tier numbers of its day, and finds the peak across acts by name', async () => {
    await synced([detailedMatch('n1', [{ win: 'Blue' }])]);
    // Tier 21 meant Immortal 1 back then, which outranks the Ascendant 1 (also 21) won at last act.
    expect((await getStats(false, { act: 'act-ancient' })).rank.tierName).toBe('IMMORTAL 1');
    expect((await getStats()).peak).toEqual({ tierName: 'IMMORTAL 1', icon: 'IMMORTAL 1.png', act: 'V26 // ACT I' });
  });

  it('takes the peak from the highest tier a game was won at, ignoring tiers with no wins', async () => {
    mmr.QueueSkills.competitive.SeasonalInfoBySeasonID['act-ancient'].NumberOfGames = 0;
    await synced([detailedMatch('n1', [{ win: 'Blue' }])]);
    expect((await getStats()).peak).toMatchObject({ tierName: 'ASCENDANT 1', act: 'V26 // ACT IV' });
    mmr.QueueSkills.competitive.SeasonalInfoBySeasonID['act-ancient'].NumberOfGames = 20;
  });

  it('has no peak and no extra acts on state stored before the season summary was kept', async () => {
    storeMatches([detailedMatch('n1', [{ win: 'Blue' }])]);
    const stats = await getStats();
    expect(stats.peak).toBeNull();
    expect(stats.acts.map(a => a.id)).toEqual(['act-now']);
  });

  it('keeps the season summary when a later sync cannot reach the MMR endpoint', async () => {
    await synced([detailedMatch('n1', [{ win: 'Blue' }])]);
    world.handlers.unshift(url => (url.pathname.startsWith('/mmr/v1/players/') && !url.pathname.endsWith('updates') ? { status: 500, body: {} } : null));
    expect((await getStats(true)).acts).toHaveLength(3);
  });
});

describe('overview extras', () => {
  it('adds roles, round win rate, playtime and the badges on a match row', async () => {
    const wipe = ['e1', 'e2', 'e3'].map((v, i) => ({ k: ME, v, t: i + 1 }));
    storeMatches([detailedMatch('m1', [{ win: 'Blue', kills: wipe }, { win: 'Blue' }, { win: 'Red', kills: [{ k: 'e1', v: ME, t: 1 }] }])]);
    const stats = await getStats();
    expect(stats.byRole).toMatchObject([{ key: 'Duelist', icon: 'duelist.png', games: 1, wins: 1 }]);
    expect(stats.totals).toMatchObject({ roundWin: 66.7, playtime: 1 });
    // Two of three rounds with a kill, assist, survival or trade: 67% is short of "high KAST".
    expect(stats.recent[0]).toMatchObject({ multi: 1, aces: 0, clutches: 0, highKast: false });
  });

  it.each([[4, true], [3, false]])('calls KAST high from 80%% (%i of 5 rounds)', async (good, high) => {
    const rounds = Array.from({ length: 5 }, (_, i) => (i < good ? { win: 'Blue' } : { win: 'Red', kills: [{ k: 'e1', v: ME, t: 1 }] }));
    storeMatches([detailedMatch('m1', rounds)]);
    expect((await getStats()).recent[0].highKast).toBe(high);
  });
});
