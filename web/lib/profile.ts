// Another player's profile: rank, recent ranked results and, when Riot allows it, the match
// they're in right now. Everything comes from Riot with the linked account's own tokens —
// the MMR endpoints answer for any puuid. Only turning a name#tag into a puuid needs an
// outside service (Henrik's API, enabled by HENRIK_API_KEY).
import { riotContext, type RiotSession } from './shop';
import { getCurrentGame, getCurrentMatch, getRiotIds } from './riot';
import { ctxFor, fetchCompetitiveUpdates, fetchMmr, getAssets, readRank, searchKnownPlayers } from './stats';

export interface LivePlayer {
  puuid: string;
  name: string | null;
  agent: string;
  agentIcon: string | null;
  level: number | null;
}

export interface LiveMatch {
  map: string;
  mapArt: string | null;
  teams: { id: string; theirs: boolean; players: LivePlayer[] }[];
}

export interface PlayerProfile {
  puuid: string;
  name: string | null;
  tag: string | null;
  /** Null when Riot wouldn't return their MMR. */
  rank: { tier: number; tierName: string; icon: string | null; rr: number; wins: number; games: number } | null;
  /** Ranked results, newest first. */
  recent: { id: string; at: number; delta: number; map: string; mapArt: string | null }[];
  /** Null when they aren't in a match, or Riot won't show it to us. */
  live: LiveMatch | null;
  fetchedAt: number;
}

export class PlayerLookupError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'PlayerLookupError';
  }
}

const PUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Puuids end up inside Riot URLs, so anything that isn't one is refused outright. */
export const isPuuid = (value: string) => PUUID.test(value);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// A profile costs five Riot calls; a sheet reopened within a minute reuses the last one.
const TTL = 60_000;
const MAX_CACHED = 50;
const cache = new Map<string, { at: number; value: Promise<PlayerProfile> }>();

export function getPlayerProfile(puuid: string, region?: string): Promise<PlayerProfile> {
  if (!isPuuid(puuid)) return Promise.reject(new PlayerLookupError('Not a player id', 400));
  const key = puuid.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;

  const value = buildProfile(key, region);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  // Oldest first out; a Map iterates in insertion order.
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return value;
}

async function buildProfile(puuid: string, region?: string): Promise<PlayerProfile> {
  const ctx = ctxFor(await riotContext(), region);

  const [assets, mmr, updates, ids, live] = await Promise.all([
    getAssets(),
    fetchMmr(ctx, puuid).catch(() => null),
    fetchCompetitiveUpdates(ctx, puuid).catch(() => null),
    getRiotIds(ctx, [puuid]).catch(() => []),
    liveMatch(ctx, puuid),
  ]);
  if (!mmr && !updates) throw new PlayerLookupError("Riot wouldn't share this player's stats", 502);

  const rank = mmr ? readRank(mmr, assets.actId) : null;
  const tier = rank ? assets.tier(rank.tier) : null;
  const id = ids.find(p => p?.Subject?.toLowerCase() === puuid);

  return {
    puuid,
    name: id?.GameName || null,
    tag: id?.TagLine || null,
    rank: rank && tier ? { ...rank, tierName: tier.name, icon: tier.icon } : null,
    recent: (updates?.Matches ?? [])
      .filter(m => m?.MatchID)
      .map(m => {
        const map = assets.map(m.MapID ?? '');
        const at = num(m.MatchStartTime);
        return { id: m.MatchID!, at: at * (at < 1e12 ? 1000 : 1), delta: num(m.RankedRatingEarned), map: map.name, mapArt: map.art };
      }),
    live,
    fetchedAt: Date.now(),
  };
}

/** Best effort: Riot may refuse to say what match someone else is in, and that's fine. */
async function liveMatch(ctx: RiotSession, puuid: string): Promise<LiveMatch | null> {
  try {
    const game = await getCurrentGame(ctx, puuid);
    if (!game?.MatchID) return null;
    const [match, assets] = await Promise.all([getCurrentMatch(ctx, game.MatchID), getAssets()]);
    const players = Array.isArray(match.Players) ? match.Players : [];
    // Players who hide their name in-game stay hidden here too.
    const shown = new Set(players.filter(p => !p.PlayerIdentity?.Incognito).map(p => p.Subject));
    const ids = await getRiotIds(ctx, [...shown]).catch(() => []);
    const names = new Map(ids.filter(p => shown.has(p.Subject)).map(p => [p.Subject, `${p.GameName}#${p.TagLine}`]));
    const theirTeam = players.find(p => p.Subject?.toLowerCase() === puuid)?.TeamID;
    const map = assets.map(match.MapID ?? '');

    return {
      map: map.name,
      mapArt: map.art,
      teams: [...new Set(players.map(p => p.TeamID))]
        .map(teamId => ({
          id: teamId,
          theirs: teamId === theirTeam,
          players: players.filter(p => p.TeamID === teamId).map(p => {
            const agent = assets.agent(p.CharacterID ?? '');
            return {
              puuid: p.Subject,
              name: names.get(p.Subject) ?? null,
              agent: agent.name,
              agentIcon: agent.icon,
              level: p.PlayerIdentity?.Incognito ? null : p.PlayerIdentity?.AccountLevel ?? null,
            };
          }),
        }))
        .sort((a, b) => Number(b.theirs) - Number(a.theirs)),
    };
  } catch {
    return null;
  }
}

/* ---------- name#tag lookup ---------- */

export const lookupEnabled = () => Boolean(process.env.HENRIK_API_KEY);

/** Splits "name#tag". Riot names can contain spaces but never a "#". */
export function parseRiotId(input: string): { name: string; tag: string } | null {
  const [name, tag, ...rest] = input.split('#').map(s => s.trim());
  if (rest.length || !name || !tag || name.length > 16 || tag.length > 5) return null;
  return { name, tag };
}

/** Resolves a Riot ID to a puuid and region through Henrik's API. */
export async function lookupPlayer(riotId: string): Promise<{ puuid: string; region: string | null; name: string; tag: string }> {
  const id = parseRiotId(riotId);
  if (!id) throw new PlayerLookupError('Enter a Riot ID like name#tag', 400);

  // Someone from a stored match needs no outside service.
  const wanted = `${id.name}#${id.tag}`.toLowerCase();
  const met = (await searchKnownPlayers(wanted, 1).catch(() => [])).find(p => p.name.toLowerCase() === wanted);
  if (met) return { puuid: met.puuid, region: null, name: met.name.split('#')[0], tag: met.name.split('#')[1] ?? id.tag };

  const key = process.env.HENRIK_API_KEY;
  if (!key) throw new PlayerLookupError("Not someone from your matches. Searching everyone needs a HENRIK_API_KEY.", 501);

  const url = `https://api.henrikdev.xyz/valorant/v2/account/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`;
  const res = await fetch(url, { headers: { Authorization: key }, cache: 'no-store', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res) throw new PlayerLookupError('Player search is unreachable right now', 502);
  if (res.status === 404) throw new PlayerLookupError(`No player called ${id.name}#${id.tag}`, 404);
  if (res.status === 429) throw new PlayerLookupError('Too many searches — try again in a minute', 429);
  const body = (await res.json().catch(() => null)) as { data?: { puuid?: string; region?: string; name?: string; tag?: string } } | null;
  const puuid = body?.data?.puuid;
  if (!res.ok || !puuid || !isPuuid(puuid)) throw new PlayerLookupError(`Player search failed (HTTP ${res.status})`, 502);
  return { puuid, region: body.data?.region ?? null, name: body.data?.name ?? id.name, tag: body.data?.tag ?? id.tag };
}
