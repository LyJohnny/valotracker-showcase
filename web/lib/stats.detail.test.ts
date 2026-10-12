import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ME, callsTo, detailedMatch, fakeShop, fakeStorage, resetWorld, storeMatches, stubAssets, world, type Handler } from './test-riot';

vi.mock('node:https', async () => (await import('./test-riot')).fakeHttps);
vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./shop', async () => (await import('./test-riot')).fakeShop);

import { getMatch, getStats } from './stats';

const assets = {
  '/v1/agents': Array.from({ length: 6 }, (_, i) => ({ uuid: `agent-${i}`, displayName: `Agent${i}`, displayIconSmall: null, isPlayableCharacter: true })),
  '/v1/weapons': [{ uuid: 'vandal-id', displayName: 'Vandal', displayIcon: 'vandal.png', killStreamIcon: null }],
};
const nameService = (known: Record<string, string>): Handler => url =>
  url.pathname === '/name-service/v2/players'
    ? { body: Object.entries(known).map(([Subject, GameName]) => ({ Subject, GameName, TagLine: 'NA1' })) }
    : null;
const rows = async (id: string) => (await getMatch(id)).teams.flatMap(t => t.players);
const me = async (id: string) => (await rows(id)).find(p => p.you)!;

beforeEach(() => {
  resetWorld();
  stubAssets(assets);
  fakeStorage.readJson.mockClear();
  fakeShop.riotContext.mockClear();
});

describe('player names', () => {
  it('fills the blank names Riot sends from the name service, and keeps them', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue' }])]);
    world.handlers.push(nameService({ [ME]: 'Johnny', m1: 'Mate One', e1: 'Foe One' }));

    const first = await rows('m1');
    expect(first.find(p => p.puuid === 'e1')).toMatchObject({ name: 'Foe One#NA1', named: true });
    expect(first.find(p => p.you)).toMatchObject({ name: 'Johnny#NA1', named: true });
    // Nobody is "Hidden player": with no name, the agent's name stands in.
    expect(first.find(p => p.puuid === 'e2')).toMatchObject({ name: 'Agent4', named: false });
    expect(world.files.get('names.json')).toEqual({ [ME]: 'Johnny#NA1', m1: 'Mate One#NA1', e1: 'Foe One#NA1' });
  });

  it('asks only about players it has no name for', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue' }])]);
    const all = { [ME]: 'a', m1: 'b', m2: 'c', e1: 'd', e2: 'e', e3: 'f' };
    world.handlers.push(nameService(all));
    await rows('m1');
    await rows('m1');
    expect(callsTo('/name-service/')).toHaveLength(1);
  });

  it('still shows the match when the name service is down or there is no session', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue' }])]);
    world.handlers.push(url => (url.pathname.startsWith('/name-service/') ? { status: 500, body: {} } : null));
    expect((await rows('m1')).every(p => !p.named && p.name.startsWith('Agent'))).toBe(true);

    fakeShop.riotContext.mockRejectedValueOnce(new Error('No Riot session'));
    expect(await rows('m1')).toHaveLength(6);
    expect(world.files.has('names.json')).toBe(false);
  });

  it('ignores names for players it never asked about, and blank ones', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue' }])]);
    world.handlers.push(nameService({ stranger: 'Injected', e1: '' }));
    await rows('m1');
    expect(world.files.has('names.json')).toBe(false);
  });

  it('leaves observers off the scoreboard and out of the placement', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue' }], { observer: true })]);
    expect(await rows('m1')).toHaveLength(6);
    expect((await getStats()).recent[0].place).toBe(1);
  });
});

describe('round tallies', () => {
  it('orders kills by roundTime: first blood goes to the earliest kill, not the first listed', async () => {
    // Listed order is by player (me first); e1's kill happened earlier.
    storeMatches([detailedMatch('m1', [{ win: 'Red', kills: [{ k: ME, v: 'e2', t: 9000 }, { k: 'e1', v: 'm1', t: 2000 }] }])]);
    const board = await rows('m1');
    expect(board.find(p => p.puuid === 'e1')).toMatchObject({ fb: 1, fd: 0 });
    expect(board.find(p => p.puuid === 'm1')).toMatchObject({ fd: 1 });
    expect(board.find(p => p.you)).toMatchObject({ fb: 0 });
  });

  it.each([[3000, 100], [3001, 0]])('counts a death as traded when the killer dies %ims later (KAST %i)', async (gap, kast) => {
    storeMatches([detailedMatch('m1', [{ win: 'Red', kills: [{ k: 'e1', v: ME, t: 10_000 }, { k: 'm1', v: 'e1', t: 10_000 + gap }] }])]);
    expect((await me('m1')).kast).toBe(kast);
  });

  it('measures damage delta, multikills, aces and weapon kills', async () => {
    const wipe = ['e1', 'e2', 'e3', 'e1', 'e2'].map((v, i) => ({ k: ME, v, t: 1000 * (i + 1) }));
    storeMatches([detailedMatch('m1', [
      { win: 'Blue', kills: wipe, dmg: [[ME, 'e1', 300, 2], ['e1', ME, 80]] },
      { win: 'Blue', kills: [{ k: ME, v: 'e1', t: 1, type: 'Ability', item: 'ult' }, { k: ME, v: 'e2', t: 2 }, { k: ME, v: ME, t: 3, type: 'Fall' }] },
    ])]);
    expect(await me('m1')).toMatchObject({ ddDelta: 110, mk: 1, adr: 150 });
    const stats = await getStats();
    expect(stats.totals).toMatchObject({ aces: 1, multiKills: 1, ddDelta: 110, firstKills: 2, mvps: 1 });
    // The ability kill and the fall aren't weapon kills.
    expect(stats.weapons).toEqual([{ id: 'vandal-id', name: 'Vandal', icon: 'vandal.png', kills: 6 }]);
    expect(stats.accuracy).toEqual({ head: 2, body: 1, leg: 0 });
  });

  it('credits a clutch only to the last player standing on the winning side', async () => {
    const clutch = { win: 'Blue', ceremony: 'CeremonyClutch', kills: [{ k: 'e1', v: 'm1', t: 1 }, { k: 'e1', v: 'm2', t: 2 }, { k: ME, v: 'e1', t: 3 }] };
    const mateSurvives = { win: 'Blue', ceremony: 'CeremonyClutch', kills: [{ k: 'e1', v: 'm1', t: 1 }] };
    const theirs = { win: 'Red', ceremony: 'CeremonyClutch', kills: [{ k: 'e1', v: 'm1', t: 1 }, { k: 'e1', v: 'm2', t: 2 }] };
    // Everyone died and the spike won it: nobody was left standing to take the credit.
    const posthumous = { win: 'Blue', ceremony: 'CeremonyClutch', kills: [{ k: 'e1', v: 'm1', t: 1 }, { k: 'e1', v: 'm2', t: 2 }, { k: 'e1', v: ME, t: 3 }] };
    storeMatches([detailedMatch('m1', [clutch, mateSurvives, theirs, posthumous])]);
    expect((await getStats()).totals.clutches).toBe(1);
  });

  it('reports how each round ended and the duels against each enemy', async () => {
    storeMatches([detailedMatch('m1', [
      { win: 'Blue', code: 'Defuse', ceremony: 'CeremonyFlawless', kills: [{ k: ME, v: 'e1', t: 1 }, { k: ME, v: 'e1', t: 2 }] },
      { win: 'Red', code: '', result: 'Round timer expired', kills: [{ k: 'e1', v: ME, t: 1 }] },
    ])]);
    const detail = await getMatch('m1');
    expect(detail.rounds.map(r => [r.code, r.ceremony, r.kills, r.died])).toEqual([['Defuse', 'Flawless', 2, false], ['Time', '', 0, true]]);
    expect(detail.duels[0]).toMatchObject({ puuid: 'e1', kills: 2, deaths: 1 });
    expect((await getStats()).totals.flawless).toBe(1);
  });
});

describe('summaries and playlists', () => {
  it('rebuilds a summary stored before the new fields existed, once', async () => {
    storeMatches([detailedMatch('m1', [{ win: 'Blue', kills: [{ k: ME, v: 'e1', t: 1 }] }])]);
    world.files.set('matches/summaries.json', { m1: { id: 'm1', at: 5, mapId: '', queueId: 'competitive', agentId: '', won: true, scoreAlly: 1, scoreEnemy: 0, kills: 0, deaths: 0, assists: 0, score: 0, rounds: 1, damage: 0, head: 0, body: 0, leg: 0, kast: 100 } });
    expect((await getStats()).totals.firstKills).toBe(1);
    expect((world.files.get('matches/summaries.json') as Record<string, { v: number }>).m1.v).toBe(5);

    fakeStorage.readJson.mockClear();
    await getStats();
    expect(fakeStorage.readJson.mock.calls.filter(c => c[0] === 'matches/m1.json')).toHaveLength(0);
  });

  it('reads an unreadable stored match once, not on every request, and leaves it out of the numbers', async () => {
    storeMatches([detailedMatch('good', [{ win: 'Blue' }])]);
    world.files.set('matches/index.json', { ids: ['good', 'gone', 'junk'], updatedAt: 1 });
    world.files.set('matches/junk.json', { players: 'nope' });
    expect((await getStats()).totals.matches).toBe(1);
    expect((await getStats(false, { queue: 'all' })).totals.matches).toBe(1);

    fakeStorage.readJson.mockClear();
    expect((await getStats()).totals.matches).toBe(1);
    expect(fakeStorage.readJson.mock.calls.filter(c => String(c[0]).match(/gone|junk/))).toHaveLength(0);
  });

  it('shows ranked by default, keeps deathmatch out of it, and honours the playlist asked for', async () => {
    storeMatches([
      detailedMatch('c1', [{ win: 'Blue' }], { at: 3 }),
      detailedMatch('d1', [{ win: 'Red' }], { queue: 'deathmatch', at: 2 }),
      detailedMatch('d2', [{ win: 'Red' }], { queue: 'deathmatch', at: 1 }),
    ]);
    const ranked = await getStats();
    expect([ranked.queue, ranked.totals.matches, ranked.totals.wins]).toEqual(['competitive', 1, 1]);
    expect(ranked.queues).toEqual([{ id: 'deathmatch', name: 'Deathmatch', games: 2 }, { id: 'competitive', name: 'Competitive', games: 1 }]);
    expect((await getStats(false, { queue: 'deathmatch' })).recent.map(m => m.id)).toEqual(['d1', 'd2']);
    expect((await getStats(false, { queue: 'all' })).totals.matches).toBe(3);
    expect((await getStats(false, { queue: 'no-such-queue' })).queue).toBe('competitive');
  });

  it('falls back to everything when nothing ranked is stored, and copes with no matches at all', async () => {
    storeMatches([detailedMatch('d1', [{ win: 'Red' }], { queue: 'deathmatch' })]);
    expect((await getStats()).queue).toBe('all');
    storeMatches([]);
    const empty = await getStats();
    expect(empty.totals).toMatchObject({ matches: 0, kd: 0, hs: 0, kast: null });
    expect(empty.weapons).toEqual([]);
  });
});
