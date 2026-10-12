import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callsTo, resetWorld, stubAssets, world, type Handler } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getPlayerProfile, isPuuid, lookupPlayer, parseRiotId } from './profile';

const ACT = 'act-1';
const assets = {
  '/v1/seasons': [{ uuid: ACT, type: 'EAresSeasonType::Act', startTime: '2000-01-01T00:00:00Z', endTime: '2999-01-01T00:00:00Z' }],
  '/v1/competitivetiers': [{ tiers: [{ tier: 21, tierName: 'ASCENDANT 1', largeIcon: 'asc.png', smallIcon: null }] }],
  '/v1/maps': [{ uuid: 'm', displayName: 'Ascent', mapUrl: '/Game/Maps/Ascent/Ascent', listViewIcon: 'ascent.png', splash: null }],
  '/v1/agents': [{ uuid: 'jett', displayName: 'Jett', displayIconSmall: 'jett.png', isPlayableCharacter: true }],
};

let n = 0;
/** A fresh puuid per test, so the module's profile cache never leaks between them. */
const puuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const player = (id: string, { live = false } = {}): Handler => url => {
  const p = url.pathname;
  if (p === `/mmr/v1/players/${id}`) return { body: { QueueSkills: { competitive: { SeasonalInfoBySeasonID: { [ACT]: { CompetitiveTier: 21, RankedRating: 37, NumberOfWins: 12, NumberOfGames: 20 } } } } } };
  if (p === `/mmr/v1/players/${id}/competitiveupdates`) {
    return { body: { Matches: [
      { MatchID: 'match-1', MapID: '/Game/Maps/Ascent/Ascent', MatchStartTime: 1_700_000_000_000, RankedRatingEarned: 18 },
      { MatchID: '', MapID: '', MatchStartTime: 0, RankedRatingEarned: 0 },
      { MatchID: 'match-2', MapID: '/Game/Maps/Nowhere', MatchStartTime: 1_700_000_000, RankedRatingEarned: -14 },
    ] } };
  }
  // Like Riot, this names anyone it's asked about — hiding incognito players is our job.
  if (p === '/name-service/v2/players') {
    return { body: [{ Subject: id, GameName: 'Sova main', TagLine: 'NA1' }, { Subject: 'mate', GameName: 'Mate', TagLine: 'EUW' }, { Subject: 'foe', GameName: 'Streamer', TagLine: 'TTV' }] };
  }
  if (live && p === `/core-game/v1/players/${id}`) return { body: { Subject: id, MatchID: 'live-1' } };
  if (live && p === '/core-game/v1/matches/live-1') {
    return { body: { MatchID: 'live-1', MapID: '/Game/Maps/Ascent/Ascent', Players: [
      { Subject: 'foe', TeamID: 'Red', CharacterID: 'jett', PlayerIdentity: { AccountLevel: 300, Incognito: true } },
      { Subject: id, TeamID: 'Blue', CharacterID: 'jett', PlayerIdentity: { AccountLevel: 88, Incognito: false } },
      { Subject: 'mate', TeamID: 'Blue', CharacterID: 'unknown-agent', PlayerIdentity: { AccountLevel: 12, Incognito: false } },
    ] } };
  }
  return null;
};

beforeEach(() => {
  resetWorld();
  stubAssets(assets);
});
afterEach(() => vi.useRealTimers());

describe('getPlayerProfile', () => {
  it("returns another player's rank, name and ranked results", async () => {
    const id = puuid();
    world.handlers.push(player(id));
    const profile = await getPlayerProfile(id);
    expect(profile).toMatchObject({ puuid: id, name: 'Sova main', tag: 'NA1', live: null });
    expect(profile.rank).toEqual({ tier: 21, tierName: 'ASCENDANT 1', icon: 'asc.png', rr: 37, wins: 12, games: 20 });
    // Asks Riot about them, not about the linked account.
    expect(callsTo('/mmr/v1/players/me-puuid')).toHaveLength(0);
  });

  it('drops results with no match id and reads start times given in seconds', async () => {
    const id = puuid();
    world.handlers.push(player(id));
    const { recent } = await getPlayerProfile(id);
    expect(recent).toEqual([
      { id: 'match-1', at: 1_700_000_000_000, delta: 18, map: 'Ascent', mapArt: 'ascent.png' },
      { id: 'match-2', at: 1_700_000_000_000, delta: -14, map: 'Unknown map', mapArt: null },
    ]);
  });

  it('shows the live match with their team first and hidden players left unnamed', async () => {
    const id = puuid();
    world.handlers.push(player(id, { live: true }));
    const { live } = await getPlayerProfile(id);
    expect(live?.map).toBe('Ascent');
    expect(live?.teams.map(t => [t.id, t.theirs])).toEqual([['Blue', true], ['Red', false]]);
    expect(live?.teams[0].players).toEqual([
      { puuid: id, name: 'Sova main#NA1', agent: 'Jett', agentIcon: 'jett.png', level: 88 },
      { puuid: 'mate', name: 'Mate#EUW', agent: 'Unknown', agentIcon: null, level: 12 },
    ]);
    expect(live?.teams[1].players[0]).toMatchObject({ name: null, level: null });
  });

  it('still returns the profile when Riot refuses the live match', async () => {
    const id = puuid();
    world.handlers.push(url => (url.pathname.startsWith('/core-game/') ? { status: 403, body: {} } : null), player(id));
    const profile = await getPlayerProfile(id);
    expect(profile.live).toBeNull();
    expect(profile.rank?.rr).toBe(37);
  });

  it('returns results without a rank when only the MMR call fails', async () => {
    const id = puuid();
    world.handlers.push(url => (url.pathname === `/mmr/v1/players/${id}` ? { status: 500, body: {} } : null), player(id));
    const profile = await getPlayerProfile(id);
    expect(profile.rank).toBeNull();
    expect(profile.recent).toHaveLength(2);
  });

  it('fails, and does not cache the failure, when Riot shares nothing', async () => {
    const id = puuid();
    await expect(getPlayerProfile(id)).rejects.toMatchObject({ status: 502 });
    world.handlers.push(player(id));
    expect((await getPlayerProfile(id)).name).toBe('Sova main');
  });

  it.each(['', 'me', '../../session', `${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/../x`, 'a'.repeat(5000)])('refuses %j without calling Riot', async bad => {
    await expect(getPlayerProfile(bad)).rejects.toMatchObject({ status: 400 });
    expect(world.calls).toHaveLength(0);
    expect(isPuuid(bad)).toBe(false);
  });

  it('treats a puuid the same in either case', async () => {
    const id = puuid().replace('4000', '4ABC');
    world.handlers.push(player(id.toLowerCase()));
    expect((await getPlayerProfile(id)).puuid).toBe(id.toLowerCase());
  });

  it('asks Riot once for repeated and simultaneous opens, then again after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const id = puuid();
    world.handlers.push(player(id));
    await Promise.all([getPlayerProfile(id), getPlayerProfile(id)]);
    await getPlayerProfile(id);
    expect(callsTo(`/mmr/v1/players/${id}/competitiveupdates`)).toHaveLength(1);

    vi.setSystemTime(Date.now() + 59_000);
    await getPlayerProfile(id);
    expect(callsTo(`/mmr/v1/players/${id}/competitiveupdates`)).toHaveLength(1);

    vi.setSystemTime(Date.now() + 2_000);
    await getPlayerProfile(id);
    expect(callsTo(`/mmr/v1/players/${id}/competitiveupdates`)).toHaveLength(2);
  });

  it('keeps the cache bounded', async () => {
    const first = puuid();
    world.handlers.push(url => player(url.pathname.split('/')[4] ?? '')(url) ?? player(first)(url));
    await getPlayerProfile(first);
    for (let i = 0; i < 50; i++) await getPlayerProfile(puuid());
    world.calls = [];
    await getPlayerProfile(first);
    expect(callsTo(`/mmr/v1/players/${first}`).length).toBeGreaterThan(0);
  });

  it("reads a player on another shard from that shard's servers", async () => {
    const id = puuid();
    world.handlers.push(player(id));
    await getPlayerProfile(id, 'EU');
    expect(callsTo(`https://pd.eu.a.pvp.net/mmr/v1/players/${id}`).length).toBeGreaterThan(0);
    expect(callsTo('https://pd.na.a.pvp.net/mmr/')).toHaveLength(0);
  });

  it('ignores a region it does not know', async () => {
    const id = puuid();
    world.handlers.push(player(id));
    await getPlayerProfile(id, 'evil.example.com/x?');
    expect(world.calls.every(u => u.startsWith('https://pd.na.a.pvp.net/') || u.startsWith('https://glz-na-1.na.a.pvp.net/'))).toBe(true);
  });
});

describe('parseRiotId', () => {
  it.each([
    ['Sova main#NA1', { name: 'Sova main', tag: 'NA1' }],
    ['  padded # tag ', { name: 'padded', tag: 'tag' }],
    ['a#b', { name: 'a', tag: 'b' }],
    ['x'.repeat(16) + '#12345', { name: 'x'.repeat(16), tag: '12345' }],
  ])('accepts %j', (input, out) => expect(parseRiotId(input)).toEqual(out));

  it.each(['', 'noTag', '#tag', 'name#', 'a#b#c', 'x'.repeat(17) + '#tag', 'name#123456'])('rejects %j', input => expect(parseRiotId(input)).toBeNull());
});

describe('lookupPlayer', () => {
  const found = '11111111-1111-4111-8111-111111111111';
  const henrik = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, json: async () => body })));

  beforeEach(() => vi.stubEnv('HENRIK_API_KEY', 'key-123'));
  afterEach(() => vi.unstubAllEnvs());

  it('resolves a Riot ID, sending the key as a header and escaping the name', async () => {
    henrik(200, { data: { puuid: found, region: 'eu', name: 'Sova main', tag: 'NA1' } });
    expect(await lookupPlayer('sova main#na1')).toEqual({ puuid: found, region: 'eu', name: 'Sova main', tag: 'NA1' });
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.henrikdev.xyz/valorant/v2/account/sova%20main/na1');
    expect(url).not.toContain('key-123');
    expect(init.headers).toEqual({ Authorization: 'key-123' });
  });

  it('cannot be steered to another path by the name', async () => {
    henrik(404, {});
    await lookupPlayer('../../x?y#tag').catch(() => {});
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.henrikdev.xyz/valorant/v2/account/..%2F..%2Fx%3Fy/tag');
  });

  it('says so when search is not set up, without calling out', async () => {
    vi.stubEnv('HENRIK_API_KEY', '');
    henrik(200, {});
    await expect(lookupPlayer('a#b')).rejects.toMatchObject({ status: 501 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [404, {}, 404],
    [429, {}, 429],
    [401, { errors: [{ message: 'Unauthorized' }] }, 502],
    [200, { data: {} }, 502],
    [200, { data: { puuid: '../../etc' } }, 502],
    [200, null, 502],
  ])('maps HTTP %i %j to a %i', async (status, body, expected) => {
    henrik(status, body);
    await expect(lookupPlayer('a#b')).rejects.toMatchObject({ status: expected });
  });

  it('rejects a malformed Riot ID before calling out', async () => {
    henrik(200, {});
    await expect(lookupPlayer('no tag here')).rejects.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports an unreachable service instead of throwing a raw network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(lookupPlayer('a#b')).rejects.toMatchObject({ status: 502, message: 'Player search is unreachable right now' });
  });
});
