// Test double for Riot: an in-memory store plus a fake `node:https` that answers by URL.
// Shared by the *.test.ts files; never imported by app code.
import { EventEmitter } from 'node:events';
import { vi } from 'vitest';

export const ME = 'me-puuid';

export type Handler = (url: URL) => { status?: number; body: unknown } | null;

export const world = {
  files: new Map<string, unknown>(),
  handlers: [] as Handler[],
  /** Every URL requested, in order. */
  calls: [] as string[],
};

export function resetWorld() {
  world.files.clear();
  world.handlers = [];
  world.calls = [];
}

export const callsTo = (part: string) => world.calls.filter(u => u.includes(part));

/** `vi.mock('node:https', () => fakeHttps)` */
export const fakeHttps = {
  default: {
    request(url: string, _opts: unknown, cb: (res: unknown) => void) {
      const req = new EventEmitter() as EventEmitter & { end(): void; destroy(): void; write(): void };
      req.write = () => {};
      req.destroy = () => {};
      req.end = () => {
        world.calls.push(url);
        let hit: ReturnType<Handler> = null;
        for (const h of world.handlers) if ((hit = h(new URL(url)))) break;
        const res = new EventEmitter() as EventEmitter & { statusCode: number; headers: object; setEncoding(): void };
        res.statusCode = hit ? hit.status ?? 200 : 404;
        res.headers = {};
        res.setEncoding = () => {};
        queueMicrotask(() => {
          cb(res);
          res.emit('data', JSON.stringify(hit ? hit.body : { errorCode: 'NOT_FOUND' }));
          res.emit('end');
        });
      };
      return req;
    },
  },
};

/** `vi.mock('./storage', () => fakeStorage)` — JSON round-trips so callers can't share references. */
export const fakeStorage = {
  readJson: vi.fn(async (name: string) => (world.files.has(name) ? JSON.parse(JSON.stringify(world.files.get(name))) : null)),
  writeJson: vi.fn(async (name: string, data: unknown) => void world.files.set(name, JSON.parse(JSON.stringify(data)))),
};

/** `vi.mock('./shop', () => fakeShop)` */
export const fakeShop = {
  riotContext: vi.fn(async () => ({ accessToken: 't', entitlements: 'e', clientVersion: 'v', shard: 'na', region: 'na', puuid: ME })),
};

/** valorant-api.com goes through global fetch; stats only needs it not to throw. */
export function stubAssets(data: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    return { ok: true, status: 200, json: async () => ({ data: data[path] ?? [] }) };
  }));
}

/** A minimal finished match with `puuid` on the winning Blue team. Names are blank, as Riot now sends them. */
export function rawMatch(id: string, at: number, puuid = ME) {
  return {
    matchInfo: { matchId: id, mapId: '/Game/Maps/Ascent/Ascent', gameStartMillis: at, gameLengthMillis: 1_800_000, queueID: 'competitive' },
    players: [
      { subject: puuid, gameName: '', tagLine: '', characterId: 'agent-1', teamId: 'Blue', competitiveTier: 15, stats: { score: 5000, kills: 20, deaths: 10, assists: 5, roundsPlayed: 20 } },
      { subject: 'foe', gameName: '', tagLine: '', characterId: 'agent-2', teamId: 'Red', competitiveTier: 14, stats: { score: 3000, kills: 10, deaths: 20, assists: 2, roundsPlayed: 20 } },
    ],
    teams: [{ teamId: 'Blue', won: true, roundsWon: 13 }, { teamId: 'Red', won: false, roundsWon: 7 }],
    roundResults: [],
  };
}

/**
 * Riot serving `ids` (newest first) as the account's history, paged like the real endpoint.
 * `broken` ids answer match-details with that status instead of a match.
 */
export function serveHistory(ids: string[], broken: Record<string, number> = {}, puuid = ME): Handler {
  return url => {
    if (url.pathname.startsWith('/match-history/')) {
      const start = Number(url.searchParams.get('startIndex'));
      const end = Number(url.searchParams.get('endIndex'));
      return { body: { Total: ids.length, History: ids.slice(start, end).map(MatchID => ({ MatchID })) } };
    }
    if (url.pathname.startsWith('/match-details/')) {
      const id = url.pathname.split('/').pop()!;
      if (broken[id]) return { status: broken[id], body: { errorCode: 'X' } };
      const n = ids.indexOf(id);
      return n < 0 ? null : { body: rawMatch(id, 1_000_000 - n, puuid) };
    }
    if (url.pathname.endsWith('/competitiveupdates')) return { body: { Matches: [] } };
    if (url.pathname.startsWith('/mmr/')) return { body: {} };
    return null;
  };
}

export interface FakeKill { k: string; v: string; t: number; type?: string; item?: string; assist?: string[] }
export interface FakeRound {
  win: string; ceremony?: string; code?: string; result?: string; kills?: FakeKill[]; dmg?: [from: string, to: string, damage: number, head?: number][];
  /** The winners' side, "Attacker" or "Defender". */
  role?: string;
  /** The gun each player started the round holding. */
  guns?: Record<string, string>;
}

/** A match in Riot's real shape: me + m1, m2 on Blue against e1, e2, e3 on Red. */
export function detailedMatch(id: string, rounds: FakeRound[], opts: { queue?: string; at?: number; scores?: Record<string, number>; observer?: boolean; season?: string; tiers?: Record<string, number> } = {}) {
  const roster = [ME, 'm1', 'm2', 'e1', 'e2', 'e3'];
  const blueWins = rounds.filter(r => r.win === 'Blue').length;
  return {
    matchInfo: { matchId: id, mapId: '/Game/Maps/Ascent/Ascent', gameStartMillis: opts.at ?? 1_000_000, gameLengthMillis: 1, queueID: opts.queue ?? 'competitive', seasonId: opts.season ?? 'act-now' },
    players: [
      ...roster.map((subject, i) => ({
        subject, gameName: '', tagLine: '', characterId: `agent-${i}`, teamId: i < 3 ? 'Blue' : 'Red', competitiveTier: opts.tiers?.[subject] ?? 15, isObserver: false,
        stats: { score: opts.scores?.[subject] ?? 1000 - i, kills: 0, deaths: 0, assists: 0, roundsPlayed: rounds.length },
      })),
      ...(opts.observer ? [{ subject: 'caster', gameName: '', tagLine: '', characterId: '', teamId: 'Neutral', competitiveTier: 0, isObserver: true, stats: { score: 99999, kills: 0, deaths: 0, assists: 0, roundsPlayed: 0 } }] : []),
    ],
    teams: [{ teamId: 'Blue', won: blueWins * 2 > rounds.length, roundsWon: blueWins }, { teamId: 'Red', won: blueWins * 2 < rounds.length, roundsWon: rounds.length - blueWins }],
    roundResults: rounds.map((r, n) => ({
      roundNum: n, winningTeam: r.win, ...(r.role && { winningTeamRole: r.role }), roundCeremony: r.ceremony ?? 'CeremonyDefault', roundResultCode: r.code ?? 'Elimination', roundResult: r.result ?? 'Eliminated',
      playerStats: roster.map(subject => ({
        subject,
        kills: (r.kills ?? []).filter(k => k.k === subject).map(k => ({
          killer: k.k, victim: k.v, roundTime: k.t, gameTime: k.t + n * 100_000, assistants: k.assist ?? [],
          finishingDamage: { damageType: k.type ?? 'Weapon', damageItem: k.item ?? 'VANDAL-ID', isSecondaryFireMode: false },
        })),
        damage: (r.dmg ?? []).filter(d => d[0] === subject).map(d => ({ receiver: d[1], damage: d[2], headshots: d[3] ?? 0, bodyshots: 1, legshots: 0 })),
        ...(r.guns?.[subject] && { economy: { weapon: r.guns[subject], loadoutValue: 3900 } }),
      })),
    })),
  };
}

/** Stores a match as the sync would have, so getStats/getMatch can read it with no Riot calls. */
export function storeMatches(matches: ReturnType<typeof detailedMatch>[], extra: Record<string, unknown> = {}) {
  for (const m of matches) world.files.set(`matches/${m.matchInfo.matchId}.json`, m);
  world.files.set('matches/index.json', { ids: matches.map(m => m.matchInfo.matchId), updatedAt: 1 });
  world.files.set('stats-sync.json', { lastSync: Date.now() + 1e9, puuid: ME, rank: { tier: 15, rr: 40, wins: 1, games: 2 }, rr: [], caughtUp: true, ...extra });
}
