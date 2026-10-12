// Stats tab: rank, RR history and match stats for the linked account.
// Riot only serves the last ~20 matches, so every detail we fetch is stored under
// matches/{id}.json — the history here grows past Riot's window and never re-fetches.
import https from 'node:https';
import { readJson, writeJson } from './storage';
import { riotContext, type RiotSession } from './shop';
import { getRiotIds, RelinkNeededError, SHARDS } from './riot';
import { buildCoach, type Coach } from './coach';

const CLIENT_PLATFORM = 'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9';

const SYNC_INTERVAL = 5 * 60_000;
const HISTORY_PAGE = 20;
// How far back a sync walks the match history; Riot drops details older than this anyway.
// How far a regular sync walks the match history. Older matches are the backfill's job
// (importHistory), which works through the rest from a saved position.
const HISTORY_DEPTH = 100;
// The backfill fetches this many match details at once.
const IMPORT_PARALLEL = 3;
// The match list sent to the client; totals always cover every stored match in the playlist.
const MAX_LISTED = 200;
// Bumped whenever StoredSummary gains fields, so old summaries get rebuilt from the stored matches.
const SUMMARY_VERSION = 5;
// A round counts as "high KAST" territory from here up.
const HIGH_KAST = 80;
// Another player's history is only walked this far: it's a courtesy look, not an archive.
const OTHER_DEPTH = 40;
// A sync happens inside a 30s request, so cap how many details it pulls at once.
const MAX_NEW_PER_SYNC = 10;
// A match whose details fail this many syncs in a row is given up on, so it can't hold a slot forever.
const MAX_FETCH_ATTEMPTS = 3;
// A death counts for KAST when the killer dies this soon after.
const TRADE_WINDOW = 3_000;
// Lost or outdated summaries are rebuilt from the stored matches, this many per request, newest first.
const MAX_BACKFILL = 120;
const NAMES_KEY = 'names.json';
// The community archive is asked at most this often; it only grows when someone requests a match.
const ARCHIVE_INTERVAL = 24 * 3600_000;
const MAX_NAMES = 5000;
// Ranked results are kept as they arrive, so the RR record outgrows Riot's window of 20.
const MAX_RR_POINTS = 300;
// Once per player, the RR record is filled back this far into Riot's older ranked results.
const RR_DEPTH = 100;

/* ---------- client view model ---------- */

export interface MatchSummary {
  id: string;
  at: number;
  map: string;
  mapArt: string | null;
  mode: string;
  agent: string;
  agentIcon: string | null;
  won: boolean | null;
  scoreAlly: number;
  scoreEnemy: number;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  adr: number;
  hs: number;
  rr: number | null;
  /** Damage dealt minus damage taken, per round. */
  ddDelta: number;
  /** 1 = top of the whole lobby by combat score. Null on summaries not yet rebuilt. */
  place: number | null;
  tierIcon: string | null;
  /** What stood out, for the badges on the row. */
  multi: number;
  aces: number;
  clutches: number;
  highKast: boolean;
  /** Totals only, from the community archive: it has no scoreboard to open. */
  lite: boolean;
}

export interface Breakdown {
  key: string;
  icon: string | null;
  games: number;
  wins: number;
  kd: number;
  acs: number;
  adr: number;
  hs: number;
  ddDelta: number;
}

export interface RankView { tier: number; tierName: string; icon: string | null; rr: number; wins: number; games: number }

export interface StatsOverview {
  /** The rank for the act being viewed — the current act's when viewing all acts. */
  rank: RankView;
  /** Highest rank won a game at, in any act Riot reports. */
  peak: { tierName: string; icon: string | null; act: string } | null;
  /** Newest first, one entry per ranked match Riot still reports. */
  rrHistory: { at: number; delta: number; tier: number; map: string }[];
  /** Newest first. */
  recent: MatchSummary[];
  totals: {
    matches: number; wins: number; losses: number;
    kd: number; kad: number; acs: number; adr: number; hs: number; kast: number | null;
    kills: number; deaths: number; assists: number;
    /** Kills per round, and damage dealt minus taken per round. */
    kpr: number; ddDelta: number;
    firstKills: number; firstDeaths: number; multiKills: number; aces: number; clutches: number; flawless: number; mvps: number;
    /** Share of rounds won, and time in matches (ms). */
    roundWin: number; playtime: number;
    /** Matches with round-by-round data. KAST, first bloods, multi-kills, clutches, MVPs and weapons only count these. */
    detailed: number;
  };
  /** Riot's own ranked record over every act played: exact, but it has no K/D or damage. */
  career: { games: number; wins: number; acts: number } | null;
  /** False when the act has a rank and record from Riot but no stored matches to break down. */
  detailed: boolean;
  /** Your whole history vs what's stored: Riot's count (every mode), matches held in full, and whether the import finished. */
  history: { total: number | null; imported: number; done: boolean } | null;
  byRole: Breakdown[];
  accuracy: { head: number; body: number; leg: number };
  weapons: { id: string; name: string; icon: string | null; kills: number }[];
  /** Playlists with stored matches, and the one these numbers are for ("all" or a queue id). */
  queues: { id: string; name: string; games: number }[];
  queue: string;
  /** Every act played, newest first, and the one these numbers are for ("all" or a season id). `games` is stored matches; `played` is Riot's count of ranked games. */
  acts: { id: string; name: string; games: number; played: number; current: boolean }[];
  act: string;
  /** Whose stats these are. */
  subject: { puuid: string; name: string | null; self: boolean };
  byAgent: Breakdown[];
  byMap: Breakdown[];
  syncedAt: number;
  problem: { message: string; relinkNeeded: boolean } | null;
  /** MMR read and coaching from recent ranked matches, whatever act and playlist are picked. */
  coach: Coach;
}

export interface ScoreRow {
  puuid: string;
  name: string;
  agent: string;
  agentIcon: string | null;
  tierName: string;
  tierIcon: string | null;
  acs: number;
  kills: number;
  deaths: number;
  assists: number;
  adr: number;
  hs: number;
  fb: number;
  fd: number;
  /** Rounds with three or more kills. */
  mk: number;
  kast: number | null;
  ddDelta: number;
  /** False when Riot gave us no name and the agent's name stands in, as it does in game. */
  named: boolean;
  you: boolean;
}

export interface MatchDetail {
  id: string;
  at: number;
  map: string;
  mapArt: string | null;
  mode: string;
  durationMs: number;
  won: boolean | null;
  scoreAlly: number;
  scoreEnemy: number;
  teams: { id: string; ally: boolean; won: boolean | null; rounds: number; players: ScoreRow[] }[];
  /** Score after each round, in order, with how it ended and what the viewer did in it. */
  rounds: { n: number; ally: number; enemy: number; wonByAlly: boolean | null; code: string; ceremony: string; kills: number; died: boolean }[];
  /** The viewer against each enemy. */
  duels: { puuid: string; name: string; agentIcon: string | null; kills: number; deaths: number }[];
}

/* ---------- stored shapes ---------- */

interface MatchIndex {
  ids: string[];
  updatedAt: number;
}

export interface RrPoint {
  id: string;
  at: number;
  delta: number;
  tier: number;
  mapId: string;
}

interface SyncState {
  lastSync: number;
  // Kept so a stored match can be re-read without asking Riot who we are.
  puuid: string;
  rank: { tier: number; rr: number; wins: number; games: number };
  rr: RrPoint[];
  /** Failed detail fetches per match id. Absent on state stored before the deep sync existed. */
  failed?: Record<string, number>;
  /** True once everything Riot still serves is stored, so later syncs only read the first page. */
  caughtUp?: boolean;
  /** Riot's count of matches in the whole history (every mode), from the last page read. */
  historyTotal?: number;
  /** The backfill's place in the history (an index into it, newest first) and whether it reached the end. */
  deep?: { cursor: number; done: boolean; at: number };
  /** The player's Riot ID, looked up once. */
  name?: string;
  /** Rank and ranked record for every act Riot reports, keyed by season id. */
  seasons?: Record<string, SyncState['rank'] & { top: number }>;
  /** When the community archive was last read, and how many older matches it has given us. */
  archiveAt?: number;
  archived?: number;
  /** True once the RR record has been filled back from Riot's older ranked results. */
  rrDeep?: boolean;
}

/** Whose stats: nobody means the linked account. Other players get their own small store. */
export interface Subject { puuid: string; region?: string }

const storeKeys = (who?: Subject) =>
  who
    ? { index: `players/${who.puuid}/index.json`, summaries: `players/${who.puuid}/summaries.json`, state: `players/${who.puuid}/sync.json` }
    : { index: 'matches/index.json', summaries: 'matches/summaries.json', state: 'stats-sync.json' };

/** A player found by name can live on another shard; their data is only served from there. */
export function ctxFor(own: RiotSession, region?: string | null): RiotSession {
  const shard = region ? SHARDS[region.toLowerCase()] : undefined;
  return shard ? { ...own, shard, region: region!.toLowerCase() } : own;
}

// Everything the overview needs from one match, with ids left unresolved so the
// stored copy stays valid when valorant-api renames an agent or map.
export interface StoredSummary {
  id: string;
  at: number;
  mapId: string;
  queueId: string;
  agentId: string;
  won: boolean | null;
  scoreAlly: number;
  scoreEnemy: number;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  rounds: number;
  damage: number;
  head: number;
  body: number;
  leg: number;
  kast: number | null;
  // Everything below arrived with later SUMMARY_VERSIONs and is absent on older stored rows.
  seasonId?: string;
  length?: number;
  v?: number;
  /** The stored match couldn't be read; kept so it isn't re-read on every request. */
  unreadable?: true;
  /** From the community archive: totals only, no rounds, so no KAST, first bloods, clutches or weapons. */
  lite?: true;
  /** Imported by the backfill: summarized, but the match itself wasn't kept (it's refetched if opened). */
  noRaw?: true;
  taken?: number;
  fk?: number;
  fd?: number;
  multi?: number;
  aces?: number;
  clutches?: number;
  flawless?: number;
  place?: number;
  tier?: number;
  weapons?: Record<string, number>;
  /** Average rank of everyone else in the lobby (unranked players left out); 0 when none had one. */
  lobby?: number;
  /** The other players' averages, per round: what "good" looked like in this lobby. */
  peers?: PeerStats;
  /** Rounds won and played on each side. */
  sides?: { atk: [won: number, played: number]; def: [won: number, played: number] };
  /** The two pistol rounds of a standard match: won, played. */
  pistol?: [won: number, played: number];
  /** Per gun held at the start of a round: rounds, kills in them, rounds won, deaths. */
  guns?: Record<string, [rounds: number, kills: number, won: number, died: number]>;
}

export interface PeerStats { acs: number; kpr: number; dpr: number; adr: number; hs: number; fk: number; fd: number; kast: number }

type Summaries = Record<string, StoredSummary>;

/* ---------- raw Riot shapes (every field optional: parsers must not throw) ---------- */

interface RawSeasonalInfo {
  CompetitiveTier?: number;
  RankedRating?: number;
  NumberOfWins?: number;
  NumberOfGames?: number;
  WinsByTier?: Record<string, number>;
}

interface RawMmr {
  LatestCompetitiveUpdate?: { SeasonID?: string; TierAfterUpdate?: number; RankedRatingAfterUpdate?: number };
  QueueSkills?: { competitive?: { SeasonalInfoBySeasonID?: Record<string, RawSeasonalInfo> } };
}

export interface RawCompetitiveUpdates {
  Matches?: { MatchID?: string; MapID?: string; MatchStartTime?: number; RankedRatingEarned?: number; TierAfterUpdate?: number }[];
}

interface RawHistory {
  Total?: number;
  History?: { MatchID?: string; GameStartTime?: number; QueueID?: string }[];
}

interface RawKill {
  killer?: string;
  victim?: string;
  assistants?: string[];
  // Riot's own match details say roundTime; the public API's name stays as a fallback.
  roundTime?: number;
  timeSinceRoundStartMillis?: number;
  finishingDamage?: { damageType?: string; damageItem?: string };
}

interface RawRound {
  roundNum?: number;
  winningTeam?: string;
  /** "Attacker" or "Defender": the side the winners were on. */
  winningTeamRole?: string;
  roundResult?: string;
  roundResultCode?: string;
  roundCeremony?: string;
  playerStats?: {
    subject?: string;
    kills?: RawKill[];
    damage?: { receiver?: string; damage?: number; legshots?: number; bodyshots?: number; headshots?: number }[];
    /** What the player bought: `weapon` is the gun they started the round holding. */
    economy?: { weapon?: string; loadoutValue?: number };
  }[];
}

interface RawMatch {
  matchInfo?: {
    matchId?: string;
    mapId?: string;
    gameStartMillis?: number;
    gameLengthMillis?: number;
    queueID?: string;
    queueId?: string;
    seasonId?: string;
    isCompleted?: boolean;
  };
  players?: {
    subject?: string;
    gameName?: string;
    tagLine?: string;
    characterId?: string;
    teamId?: string;
    competitiveTier?: number;
    isObserver?: boolean;
    stats?: { score?: number; kills?: number; deaths?: number; assists?: number; roundsPlayed?: number };
  }[];
  teams?: { teamId?: string; won?: boolean; roundsWon?: number; numPoints?: number }[];
  roundResults?: RawRound[];
}

/* ---------- http ---------- */

interface HttpResponse {
  status: number;
  body: string;
}

function request(url: string, headers: Record<string, string>): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'GET', headers, timeout: 15_000 }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => (data += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on('timeout', () => req.destroy(new Error(`Timeout: GET ${url}`)));
    req.on('error', reject);
    req.end();
  });
}

async function json<T>(res: HttpResponse, what: string): Promise<T> {
  if (res.status !== 200) throw new Error(`${what} failed: HTTP ${res.status} ${res.body.slice(0, 200)}`);
  return JSON.parse(res.body) as T;
}

function pdHeaders(ctx: RiotSession) {
  return {
    Authorization: `Bearer ${ctx.accessToken}`,
    'X-Riot-Entitlements-JWT': ctx.entitlements,
    'X-Riot-ClientVersion': ctx.clientVersion,
    'X-Riot-ClientPlatform': CLIENT_PLATFORM,
  };
}

const pd = (ctx: RiotSession) => `https://pd.${ctx.shard}.a.pvp.net`;

// Both MMR endpoints answer for any player, not just the linked account.
export async function fetchMmr(ctx: RiotSession, puuid = ctx.puuid) {
  return json<RawMmr>(await request(`${pd(ctx)}/mmr/v1/players/${puuid}`, pdHeaders(ctx)), 'MMR');
}

export async function fetchCompetitiveUpdates(ctx: RiotSession, puuid = ctx.puuid, start = 0) {
  const url = `${pd(ctx)}/mmr/v1/players/${puuid}/competitiveupdates?startIndex=${start}&endIndex=${start + HISTORY_PAGE}&queue=competitive`;
  return json<RawCompetitiveUpdates>(await request(url, pdHeaders(ctx)), 'Competitive updates');
}

async function fetchHistory(ctx: RiotSession, start = 0, puuid = ctx.puuid) {
  const url = `${pd(ctx)}/match-history/v1/history/${puuid}?startIndex=${start}&endIndex=${start + HISTORY_PAGE}`;
  return json<RawHistory>(await request(url, pdHeaders(ctx)), 'Match history');
}

async function fetchMatch(ctx: RiotSession, matchId: string) {
  return json<RawMatch>(await request(`${pd(ctx)}/match-details/v1/matches/${matchId}`, pdHeaders(ctx)), 'Match details');
}

/* ---------- assets (valorant-api.com), memoized in-process ---------- */

const ASSET_TTL = 12 * 3600_000;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();

function api<T>(path: string): Promise<T> {
  const hit = memo.get(path);
  if (hit && Date.now() - hit.at < ASSET_TTL) return hit.value as Promise<T>;
  const value = fetch(`https://valorant-api.com${path}`).then(async r => {
    if (!r.ok) throw new Error(`valorant-api ${path}: HTTP ${r.status}`);
    return (await r.json()).data as T;
  });
  memo.set(path, { at: Date.now(), value });
  value.catch(() => memo.delete(path));
  return value;
}

interface ApiMap { uuid: string; displayName: string; mapUrl: string; listViewIcon: string | null; splash: string | null }
interface ApiAgent { uuid: string; displayName: string; displayIconSmall: string | null; isPlayableCharacter: boolean; role?: { displayName: string; displayIcon: string | null } | null }
interface ApiCompSeason { seasonUuid: string; competitiveTiersUuid: string }
interface ApiTierSet { uuid?: string; tiers: { tier: number; tierName: string; largeIcon: string | null; smallIcon: string | null }[] }
interface ApiWeapon { uuid: string; displayName: string; displayIcon: string | null; killStreamIcon: string | null; category?: string }
interface ApiSeason { uuid: string; type: string | null; displayName: string; title: string | null; parentUuid: string | null; startTime: string; endTime: string }

export interface Assets {
  map(mapId: string): { name: string; art: string | null };
  agent(agentId: string): { name: string; icon: string | null };
  /** Tier numbers were renumbered when Ascendant arrived, so an old act is read with its own tier set. */
  tier(tier: number, seasonId?: string): { name: string; icon: string | null };
  /** Where a tier name sits on today's ladder, to compare ranks across acts. */
  ladder(tierName: string): number;
  role(agentId: string): { name: string; icon: string | null };
  /** `category` is Riot's class for the gun: "Rifle", "Sniper", "Sidearm"… */
  weapon(weaponId: string): { name: string; icon: string | null; category: string };
  /** An act's label ("V26 // ACT V") and when it began. */
  act(seasonId: string): { name: string; start: number };
  /** Current act, used to read the live RR out of the MMR payload. */
  actId: string | null;
}

let assetMemo: { at: number; value: Promise<Assets> } | null = null;

export function getAssets(): Promise<Assets> {
  if (assetMemo && Date.now() - assetMemo.at < ASSET_TTL) return assetMemo.value;
  const value = buildAssets();
  assetMemo = { at: Date.now(), value };
  value.catch(() => (assetMemo = null));
  return value;
}

async function buildAssets(): Promise<Assets> {
  const [maps, agents, tierSets, seasons, weapons, compSeasons] = await Promise.all([
    api<ApiMap[]>('/v1/maps').catch(() => [] as ApiMap[]),
    api<ApiAgent[]>('/v1/agents?isPlayableCharacter=true').catch(() => [] as ApiAgent[]),
    api<ApiTierSet[]>('/v1/competitivetiers').catch(() => [] as ApiTierSet[]),
    api<ApiSeason[]>('/v1/seasons').catch(() => [] as ApiSeason[]),
    api<ApiWeapon[]>('/v1/weapons').catch(() => [] as ApiWeapon[]),
    api<ApiCompSeason[]>('/v1/seasons/competitive').catch(() => [] as ApiCompSeason[]),
  ]);

  // Matches carry the map's asset path (mapUrl), not its uuid.
  const byUrl = new Map(maps.map(m => [m.mapUrl?.toLowerCase(), m]));
  const byUuid = new Map(maps.map(m => [m.uuid, m]));
  const agentById = new Map(agents.map(a => [a.uuid.toLowerCase(), a]));
  const tiers = new Map((tierSets.at(-1)?.tiers ?? []).map(t => [t.tier, t]));
  const weaponById = new Map(weapons.map(w => [w.uuid.toLowerCase(), w]));
  const setById = new Map(tierSets.map(set => [set.uuid ?? '', new Map(set.tiers.map(t => [t.tier, t]))]));
  const tiersOfSeason = new Map(compSeasons.flatMap(c => (setById.has(c.competitiveTiersUuid) ? [[c.seasonUuid, setById.get(c.competitiveTiersUuid)!] as const] : [])));
  const ladder = new Map([...tiers.values()].map(t => [t.tierName, t.tier]));
  const seasonById = new Map(seasons.map(x => [x.uuid, x]));

  const now = Date.now();
  const act = seasons.find(s => s.type?.endsWith('Act') && Date.parse(s.startTime) <= now && now <= Date.parse(s.endTime));

  return {
    map(mapId) {
      const m = byUrl.get(mapId?.toLowerCase()) ?? byUuid.get(mapId);
      return { name: m?.displayName ?? 'Unknown map', art: m?.listViewIcon ?? m?.splash ?? null };
    },
    agent(agentId) {
      const a = agentById.get(agentId?.toLowerCase());
      return { name: a?.displayName ?? 'Unknown', icon: a?.displayIconSmall ?? null };
    },
    tier(tier, seasonId) {
      const t = (seasonId ? tiersOfSeason.get(seasonId)?.get(tier) : undefined) ?? tiers.get(tier);
      return { name: t?.tierName ?? 'Unranked', icon: t?.largeIcon ?? t?.smallIcon ?? null };
    },
    ladder: tierName => ladder.get(tierName) ?? 0,
    role(agentId) {
      const r = agentById.get(agentId?.toLowerCase())?.role;
      return { name: r?.displayName ?? 'Unknown', icon: r?.displayIcon ?? null };
    },
    weapon(weaponId) {
      const w = weaponById.get(weaponId?.toLowerCase());
      return { name: w?.displayName ?? 'Unknown', icon: w?.killStreamIcon ?? w?.displayIcon ?? null, category: w?.category?.split('::').pop() ?? '' };
    },
    act(seasonId) {
      const a = seasonById.get(seasonId);
      const parent = a?.parentUuid ? seasonById.get(a.parentUuid) : undefined;
      return { name: a ? a.title ?? [parent?.displayName, a.displayName].filter(Boolean).join(' // ') : 'Unknown act', start: a ? Date.parse(a.startTime) : 0 };
    },
    actId: act?.uuid ?? null,
  };
}

const MODES: Record<string, string> = {
  competitive: 'Competitive',
  unrated: 'Unrated',
  swiftplay: 'Swiftplay',
  spikerush: 'Spike Rush',
  deathmatch: 'Deathmatch',
  ggteam: 'Escalation',
  onefa: 'Replication',
  hurm: 'Team Deathmatch',
  premier: 'Premier',
  snowball: 'Snowball Fight',
  newmap: 'New Map',
};

const modeName = (queueId: string) => MODES[queueId] ?? (queueId ? queueId[0].toUpperCase() + queueId.slice(1) : 'Custom');

/* ---------- parsing ---------- */

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const round = (n: number, places = 0) => (Number.isFinite(n) ? Number(n.toFixed(places)) : 0);
const div = (a: number, b: number) => (b > 0 ? a / b : 0);

const killTime = (k: RawKill | undefined) => num(k?.roundTime ?? k?.timeSinceRoundStartMillis);

interface Tally {
  damage: number;
  taken: number;
  head: number;
  body: number;
  leg: number;
  kast: number | null;
  fk: number;
  fd: number;
  multi: number;
  aces: number;
  clutches: number;
  weapons: Record<string, number>;
  /** Kills against, and deaths to, each other player. */
  duels: Record<string, { kills: number; deaths: number }>;
  perRound: { kills: number; died: boolean }[];
  sides: NonNullable<StoredSummary['sides']>;
  pistol: [won: number, played: number];
  guns: NonNullable<StoredSummary['guns']>;
}

// The first round of each half in a standard 13-round-win match.
const PISTOL_ROUNDS = new Set([0, 12]);

/** Everything one player did across the rounds. Zeros (and a null KAST) when rounds are missing. */
function tallyRounds(rounds: RawRound[] | undefined, puuid: string, teamOf: Map<string, string>): Tally {
  const t: Tally = {
    damage: 0, taken: 0, head: 0, body: 0, leg: 0, kast: null, fk: 0, fd: 0, multi: 0, aces: 0, clutches: 0, weapons: {}, duels: {}, perRound: [],
    sides: { atk: [0, 0], def: [0, 0] }, pistol: [0, 0], guns: {},
  };
  if (!Array.isArray(rounds) || rounds.length === 0) return t;

  const myTeam = teamOf.get(puuid);
  const duel = (other: string) => (t.duels[other] ??= { kills: 0, deaths: 0 });
  let kastRounds = 0;

  for (const [n, r] of rounds.entries()) {
    const stats = Array.isArray(r?.playerStats) ? r.playerStats : [];
    for (const ps of stats) {
      for (const d of ps?.damage ?? []) {
        if (ps?.subject === puuid) {
          t.damage += num(d?.damage);
          t.head += num(d?.headshots);
          t.body += num(d?.bodyshots);
          t.leg += num(d?.legshots);
        } else if (d?.receiver === puuid) {
          t.taken += num(d?.damage);
        }
      }
    }

    const kills = stats.flatMap(s => (Array.isArray(s?.kills) ? s.kills : [])).sort((a, b) => killTime(a) - killTime(b));
    const mine = kills.filter(k => k?.killer === puuid && k?.victim !== puuid);
    const death = kills.find(k => k?.victim === puuid);
    if (kills[0]?.killer === puuid && kills[0]?.victim !== puuid) t.fk += 1;
    if (kills[0]?.victim === puuid) t.fd += 1;
    if (mine.length >= 3) t.multi += 1;
    if (mine.length >= 5) t.aces += 1;

    for (const k of mine) {
      if (k?.victim) duel(k.victim).kills += 1;
      const item = k?.finishingDamage?.damageItem;
      if (k?.finishingDamage?.damageType === 'Weapon' && item) t.weapons[item.toLowerCase()] = (t.weapons[item.toLowerCase()] ?? 0) + 1;
    }
    if (death?.killer && death.killer !== puuid) duel(death.killer).deaths += 1;

    // A clutch: the round was won with every teammate dead and this player still standing.
    if (r?.roundCeremony === 'CeremonyClutch' && myTeam && r.winningTeam === myTeam && !death) {
      const mates = [...teamOf].filter(([id, team]) => team === myTeam && id !== puuid);
      if (mates.length > 0 && mates.every(([id]) => kills.some(k => k?.victim === id))) t.clutches += 1;
    }

    const traded = death
      ? kills.some(k => {
          if (k === death || k?.victim !== death.killer) return false;
          const gap = killTime(k) - killTime(death);
          return gap >= 0 && gap <= TRADE_WINDOW;
        })
      : false;
    const assisted = kills.some(k => Array.isArray(k?.assistants) && k.assistants.includes(puuid));
    if (mine.length > 0 || assisted || !death || traded) kastRounds += 1;
    t.perRound.push({ kills: mine.length, died: Boolean(death) });

    const won = Boolean(myTeam) && r?.winningTeam === myTeam;
    // Riot names the winners' side; ours is that one or the other.
    const role = r?.winningTeamRole === 'Attacker' || r?.winningTeamRole === 'Defender' ? r.winningTeamRole : null;
    if (role && myTeam && r?.winningTeam) {
      const side = t.sides[(role === 'Attacker') === won ? 'atk' : 'def'];
      side[0] += won ? 1 : 0;
      side[1] += 1;
    }
    if (PISTOL_ROUNDS.has(num(r?.roundNum ?? n))) {
      t.pistol[0] += won ? 1 : 0;
      t.pistol[1] += 1;
    }
    const gun = stats.find(s => s?.subject === puuid)?.economy?.weapon?.toLowerCase();
    if (gun) {
      const g = (t.guns[gun] ??= [0, 0, 0, 0]);
      g[0] += 1;
      g[1] += mine.length;
      g[2] += won ? 1 : 0;
      g[3] += death ? 1 : 0;
    }
  }

  t.kast = round(div(kastRounds, rounds.length) * 100);
  return t;
}

const teamScore = (t: { roundsWon?: number; numPoints?: number } | undefined) => num(t?.roundsWon ?? t?.numPoints);
const teamsOf = (players: NonNullable<RawMatch['players']>) => new Map(players.map(p => [p?.subject ?? '', p?.teamId ?? '']));

/** Condenses one raw match into the numbers the overview needs. Null when it can't be read. */
function summarize(raw: RawMatch | null, puuid: string): StoredSummary | null {
  const info = raw?.matchInfo;
  const players = (Array.isArray(raw?.players) ? raw.players : []).filter(p => !p?.isObserver);
  const me = players.find(p => p?.subject === puuid);
  if (!info || !me) return null;

  const teams = Array.isArray(raw?.teams) ? raw.teams : [];
  const mine = teams.find(t => t?.teamId === me.teamId);
  // Deathmatch reports one "team" per player, so the best enemy score is the runner-up.
  const others = teams.filter(t => t?.teamId !== me.teamId).map(teamScore);
  const rounds = Array.isArray(raw?.roundResults) ? raw.roundResults : [];
  const teamOf = teamsOf(players);
  const tally = tallyRounds(rounds, puuid, teamOf);
  const queueId = info.queueID ?? info.queueId ?? '';
  const lobbyPlayers = players.filter(p => p?.subject && p.subject !== puuid);
  const ranked = lobbyPlayers.map(p => num(p?.competitiveTier)).filter(t => t > 0);

  return {
    id: info.matchId ?? '',
    at: num(info.gameStartMillis),
    mapId: info.mapId ?? '',
    queueId,
    agentId: me.characterId ?? '',
    won: typeof mine?.won === 'boolean' ? mine.won : null,
    scoreAlly: teamScore(mine),
    scoreEnemy: others.length ? Math.max(...others) : 0,
    kills: num(me.stats?.kills),
    deaths: num(me.stats?.deaths),
    assists: num(me.stats?.assists),
    score: num(me.stats?.score),
    rounds: num(me.stats?.roundsPlayed),
    damage: tally.damage,
    head: tally.head,
    body: tally.body,
    leg: tally.leg,
    kast: tally.kast,
    v: SUMMARY_VERSION,
    seasonId: info.seasonId ?? '',
    length: num(info.gameLengthMillis),
    taken: tally.taken,
    fk: tally.fk,
    fd: tally.fd,
    multi: tally.multi,
    aces: tally.aces,
    clutches: tally.clutches,
    flawless: rounds.filter(r => r?.roundCeremony === 'CeremonyFlawless' && r.winningTeam === me.teamId).length,
    place: players.filter(p => num(p?.stats?.score) > num(me.stats?.score)).length + 1,
    tier: num(me.competitiveTier),
    weapons: tally.weapons,
    lobby: ranked.length ? round(ranked.reduce((a, t) => a + t, 0) / ranked.length, 2) : 0,
    ...(rounds.length > 0 && lobbyPlayers.length > 0 && { peers: peerStats(rounds, lobbyPlayers, teamOf) }),
    ...(rounds.length > 0 && { sides: tally.sides, guns: tally.guns }),
    // Other modes have shorter halves, so their round 12 is no pistol round.
    ...(rounds.length > 0 && (queueId === 'competitive' || queueId === 'unrated' || queueId === 'premier') && { pistol: tally.pistol }),
  };
}

/** Everyone else's per-round averages in one match, each player counting once. */
function peerStats(rounds: RawRound[], others: NonNullable<RawMatch['players']>, teamOf: Map<string, string>): PeerStats {
  const each = others.map(p => {
    const t = tallyRounds(rounds, p.subject!, teamOf);
    const played = num(p.stats?.roundsPlayed) || rounds.length;
    const shots = t.head + t.body + t.leg;
    return {
      acs: div(num(p.stats?.score), played), kpr: div(num(p.stats?.kills), played), dpr: div(num(p.stats?.deaths), played),
      adr: div(t.damage, played), hs: shots > 0 ? (t.head / shots) * 100 : null, fk: div(t.fk, played), fd: div(t.fd, played), kast: num(t.kast),
    };
  });
  const avg = (pick: (e: (typeof each)[number]) => number | null, places: number) => {
    const values = each.map(pick).filter((v): v is number => v !== null);
    return round(div(values.reduce((a, v) => a + v, 0), values.length), places);
  };
  return { acs: avg(e => e.acs, 1), kpr: avg(e => e.kpr, 3), dpr: avg(e => e.dpr, 3), adr: avg(e => e.adr, 1), hs: avg(e => e.hs, 1), fk: avg(e => e.fk, 3), fd: avg(e => e.fd, 3), kast: avg(e => e.kast, 1) };
}

// Stands in for a stored match that can't be summarized, so it is read once rather than on every request.
const unreadable = (id: string): StoredSummary => ({
  id, at: 0, mapId: '', queueId: '', agentId: '', won: null, scoreAlly: 0, scoreEnemy: 0, kills: 0, deaths: 0, assists: 0,
  score: 0, rounds: 0, damage: 0, head: 0, body: 0, leg: 0, kast: null, v: SUMMARY_VERSION, unreadable: true,
});

/**
 * Drops what nothing here reads before a match is stored: the top-level `kills` list (an exact
 * copy of the per-round kills) and every player's map position at every kill. Together they are
 * most of a ~580 KB match, and a stored match is read in full each time its scoreboard opens.
 */
function slimMatch(raw: RawMatch): RawMatch {
  // A copy, so the caller's object (about to be summarized) is left alone.
  const slim = JSON.parse(JSON.stringify(raw)) as RawMatch & { kills?: unknown };
  delete slim.kills;
  for (const r of Array.isArray(slim.roundResults) ? slim.roundResults : []) {
    const round = r as Record<string, unknown>;
    delete round.plantPlayerLocations;
    delete round.defusePlayerLocations;
    for (const ps of Array.isArray(r?.playerStats) ? r.playerStats : []) {
      for (const k of Array.isArray(ps?.kills) ? ps.kills : []) delete (k as Record<string, unknown>).playerLocations;
    }
  }
  return slim;
}

/* ---------- sync ---------- */

const emptyIndex = (): MatchIndex => ({ ids: [], updatedAt: 0 });

async function loadStore(who?: Subject) {
  const keys = storeKeys(who);
  const [index, summaries, state] = await Promise.all([
    readJson<MatchIndex>(keys.index),
    readJson<Summaries>(keys.summaries),
    readJson<SyncState>(keys.state),
  ]);
  return {
    index: index && Array.isArray(index.ids) ? index : emptyIndex(),
    summaries: summaries && typeof summaries === 'object' ? summaries : {},
    state,
  };
}

/** Rank and ranked record for every act in the MMR payload that was actually played. */
function readSeasons(mmr: RawMmr | null): NonNullable<SyncState['seasons']> {
  const out: NonNullable<SyncState['seasons']> = {};
  for (const [id, info] of Object.entries(mmr?.QueueSkills?.competitive?.SeasonalInfoBySeasonID ?? {})) {
    if (num(info?.NumberOfGames) <= 0) continue;
    // The highest tier a game was won at; the act's closing tier when Riot lists none.
    const won = Object.entries(info?.WinsByTier ?? {}).filter(([, n]) => num(n) > 0).map(([t]) => Number(t)).filter(Number.isFinite);
    out[id] = { tier: num(info?.CompetitiveTier), rr: num(info?.RankedRating), wins: num(info?.NumberOfWins), games: num(info?.NumberOfGames), top: Math.max(num(info?.CompetitiveTier), ...won) };
  }
  return out;
}

export function readRank(mmr: RawMmr | null, actId: string | null): SyncState['rank'] {
  const latest = mmr?.LatestCompetitiveUpdate;
  const seasonal = mmr?.QueueSkills?.competitive?.SeasonalInfoBySeasonID ?? {};
  const info = seasonal[actId ?? ''] ?? seasonal[latest?.SeasonID ?? ''];
  return {
    tier: num(info?.CompetitiveTier ?? latest?.TierAfterUpdate),
    rr: num(info?.RankedRating ?? latest?.RankedRatingAfterUpdate),
    wins: num(info?.NumberOfWins),
    games: num(info?.NumberOfGames),
  };
}

/**
 * Walks the match history for ids we haven't stored. Until the back catalogue is stored the
 * walk goes deep, because capping each sync at the newest few leaves older matches behind
 * ones we already have; after that a page containing anything known ends it.
 */
async function findUnstored(ctx: RiotSession, puuid: string, depth: number, settled: (id: string) => boolean, limit: number, caughtUp: boolean) {
  const fresh = new Set<string>();
  let reported: number | undefined;
  for (let start = 0; start < depth; start += HISTORY_PAGE) {
    // Only the first page has to succeed; a failed deeper page ends the walk without finishing it.
    const page = start === 0 ? await fetchHistory(ctx, 0, puuid) : await fetchHistory(ctx, start, puuid).catch(() => null);
    if (!page) return { fresh: [...fresh], reachedEnd: false, total: reported };
    const rows = Array.isArray(page.History) ? page.History : [];
    const ids = rows.map(h => h?.MatchID ?? '').filter(id => id !== '');
    for (const id of ids) if (!settled(id)) fresh.add(id);

    const total = typeof page.Total === 'number' ? page.Total : Infinity;
    if (start === 0 && Number.isFinite(total)) reported = total;
    if (rows.length < HISTORY_PAGE || start + HISTORY_PAGE >= total) break;
    if (caughtUp && ids.some(settled)) break;
    if (fresh.size >= limit) return { fresh: [...fresh], reachedEnd: false, total: reported };
  }
  // "End" here means the end of the recent stretch this walk covers, not of the history: below the
  // depth cap, importHistory takes over. (Treating the cap as the end once read as "Riot has no more".)
  return { fresh: [...fresh], reachedEnd: true, total: reported };
}

const rrPoint = (m: NonNullable<RawCompetitiveUpdates['Matches']>[number]): RrPoint => ({
  id: m?.MatchID ?? '',
  at: num(m?.MatchStartTime) * (num(m?.MatchStartTime) < 1e12 ? 1000 : 1),
  delta: num(m?.RankedRatingEarned),
  tier: num(m?.TierAfterUpdate),
  mapId: m?.MapID ?? '',
});

/** New ranked results folded into the kept record: newest first, each match once. */
export function mergeRr(kept: RrPoint[], fresh: RrPoint[]): RrPoint[] {
  const byId = new Map<string, RrPoint>();
  for (const p of [...fresh, ...kept]) if (p && typeof p === 'object' && p.id && !byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, MAX_RR_POINTS);
}

/** Riot's ranked results past the first page. `complete` is false when a page failed, so it's tried again. */
async function olderRr(ctx: RiotSession, puuid: string): Promise<{ points: RrPoint[]; complete: boolean }> {
  const points: RrPoint[] = [];
  for (let start = HISTORY_PAGE; start < RR_DEPTH; start += HISTORY_PAGE) {
    const page = await fetchCompetitiveUpdates(ctx, puuid, start).catch(() => null);
    if (!page) return { points, complete: false };
    const rows = Array.isArray(page.Matches) ? page.Matches : [];
    points.push(...rows.filter(m => m?.MatchID).map(rrPoint));
    if (rows.length < HISTORY_PAGE) break;
  }
  return { points, complete: true };
}

/** Pulls the matches Riot still has, storing any detail we've never seen. */
async function sync(index: MatchIndex, summaries: Summaries, state: SyncState | null, maxNew: number, who?: Subject): Promise<{ state: SyncState; added: number }> {
  const ctx = ctxFor(await riotContext(), who?.region);
  const puuid = who?.puuid ?? ctx.puuid;
  const keys = storeKeys(who);
  const assets = await getAssets();
  // Another player's raw matches aren't kept, so an outdated summary of theirs can only be refetched.
  if (who) index.ids = index.ids.filter(id => summaries[id]?.v === SUMMARY_VERSION);
  // A totals-only summary is replaced by the real thing whenever Riot still serves the match.
  const known = new Set(index.ids.filter(id => !summaries[id]?.lite));
  const failed = { ...state?.failed };
  const settled = (id: string) => known.has(id) || (failed[id] ?? 0) >= MAX_FETCH_ATTEMPTS;

  const [mmr, updates, found] = await Promise.all([
    fetchMmr(ctx, puuid).catch(() => null),
    fetchCompetitiveUpdates(ctx, puuid).catch(() => null),
    findUnstored(ctx, puuid, who ? OTHER_DEPTH : HISTORY_DEPTH, settled, maxNew, state?.caughtUp === true),
  ]);
  // A full first page means Riot may have older results; they're read back once, then kept as they come.
  const older = updates && !state?.rrDeep && (updates.Matches?.length ?? 0) >= HISTORY_PAGE ? await olderRr(ctx, puuid) : null;
  const name = state?.name ?? (await getRiotIds(ctx, [puuid]).then(ids => ids.find(i => i?.Subject === puuid && i.GameName)).then(i => (i ? `${i.GameName}#${i.TagLine ?? ''}` : undefined)).catch(() => undefined));

  // Matches that failed before go last, so a broken one can't starve the rest of their slots.
  const queue = [...found.fresh].sort((a, b) => (failed[a] ?? 0) - (failed[b] ?? 0));
  let added = 0;
  for (const id of queue.slice(0, maxNew)) {
    // One at a time: Riot rate-limits match-details hard, and a partial sync is fine.
    // A match we also played is already in storage; asking Riot again would only spend rate limit.
    const kept = who ? await readJson<RawMatch>(`matches/${id}.json`).catch(() => null) : null;
    const raw = kept ?? (await fetchMatch(ctx, id).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))));
    if (raw instanceof Error) {
      // Being rate-limited says nothing about the match; stop without counting it as a failure.
      if (raw.message.includes('HTTP 429')) break;
      failed[id] = (failed[id] ?? 0) + 1;
      continue;
    }
    // Raw matches are big; only the linked account's are worth keeping forever.
    if (!who) await writeJson(`matches/${id}.json`, slimMatch(raw));
    summaries[id] = { ...(summarize(raw, puuid) ?? unreadable(id)), id };
    index.ids.push(id);
    known.add(id);
    delete failed[id];
    added += 1;
  }

  // Only for the linked account, and only once a day: the archive changes slowly and is rate-limited.
  const archiveDue = !who && Date.now() - num(state?.archiveAt) > ARCHIVE_INTERVAL;
  const archived = archiveDue ? await importArchive(ctx, puuid, index, summaries) : null;

  if (added > 0 || num(archived) > 0) {
    // The history import may have written meanwhile: keep what it added rather than overwrite it
    // with the copy loaded at the start of this sync.
    const latest = await loadStore(who);
    for (const [id, s] of Object.entries(latest.summaries)) if (!summaries[id]) summaries[id] = s;
    index.ids.push(...latest.index.ids);
    const at = (id: string) => summaries[id]?.at ?? 0;
    index.ids = [...new Set(index.ids)].sort((a, b) => at(b) - at(a));
    index.updatedAt = Date.now();
    await Promise.all([writeJson(keys.index, index), writeJson(keys.summaries, summaries)]);
  }

  const next: SyncState = {
    lastSync: Date.now(),
    puuid,
    name,
    rank: mmr ? readRank(mmr, assets.actId) : state?.rank ?? { tier: 0, rr: 0, wins: 0, games: 0 },
    rr: mergeRr(state?.rr ?? [], [...(updates?.Matches ?? []).filter(m => m?.MatchID).map(rrPoint), ...(older?.points ?? [])]),
    rrDeep: state?.rrDeep || (updates !== null && (older === null || older.complete)),
    failed,
    caughtUp: found.reachedEnd && found.fresh.every(settled),
    historyTotal: found.total ?? state?.historyTotal,
    deep: (await readJson<SyncState>(keys.state).catch(() => null))?.deep ?? state?.deep,
    seasons: mmr ? readSeasons(mmr) : state?.seasons,
    // A failed read (null) is retried next sync rather than waiting out the day.
    archiveAt: archived === null ? state?.archiveAt : Date.now(),
    archived: num(state?.archived) + num(archived),
  };
  await writeJson(keys.state, next);
  return { state: next, added };
}

// One sync at a time per player; simultaneous callers share it.
const inflight = new Map<string, Promise<{ state: SyncState; added: number }>>();
function syncOnce(index: MatchIndex, summaries: Summaries, state: SyncState | null, maxNew: number, who?: Subject) {
  const key = who?.puuid ?? '';
  let run = inflight.get(key);
  if (!run) {
    run = sync(index, summaries, state, maxNew, who).finally(() => inflight.delete(key));
    inflight.set(key, run);
  }
  return run;
}

/* ---------- public API ---------- */

/**
 * The Stats tab payload, built from the stored match history.
 * Riot is only asked for new matches every 5 minutes; `force` skips that wait.
 */
export async function getStats(force = false, filter: { queue?: string; act?: string; who?: Subject } = {}): Promise<StatsOverview> {
  const { who } = filter;
  const { index, summaries, state } = await loadStore(who);
  let synced = state;
  let problem: StatsOverview['problem'] = null;

  if (force || !state || Date.now() - num(state.lastSync) > SYNC_INTERVAL) {
    try {
      synced = (await syncOnce(index, summaries, state, MAX_NEW_PER_SYNC, who)).state;
    } catch (e) {
      if (!state && index.ids.length === 0) throw e;
      problem = { message: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError };
    }
  }

  // Only the linked account has raw matches to rebuild from.
  if (!who && (await backfill(index.ids, summaries, synced?.puuid ?? ''))) await writeJson('matches/summaries.json', summaries);
  return buildOverview(index.ids, summaries, synced, problem, filter);
}

/**
 * Imports the match history beyond what a regular sync walks, a page at a time from a saved
 * position, until `budgetMs` runs out, Riot rate-limits, or the history ends. Each match is
 * summarized in full (KAST, first bloods, clutches…) but not kept: it's refetched if opened.
 * Run it again to continue. Positions shift as new games are played, so a page may be seen
 * twice — matches are keyed by id, and a page is only passed once all of it is handled.
 */
export async function importHistory(budgetMs: number): Promise<{ added: number; imported: number; total: number | null; done: boolean; rateLimited: boolean }> {
  const started = Date.now();
  const { index, summaries, state } = await loadStore();
  const ctx = await riotContext();
  const known = new Set(index.ids.filter(id => summaries[id] && !summaries[id].lite));
  const failed = { ...state?.failed };
  let cursor = state?.deep?.cursor ?? 0;
  let total = state?.historyTotal ?? null;
  let done = state?.deep?.done === true;
  let rateLimited = false;
  let added = 0;
  const found: Summaries = {};

  while (!done && !rateLimited && Date.now() - started < budgetMs) {
    const page = await fetchHistory(ctx, cursor).catch(() => null);
    if (!page) break;
    if (typeof page.Total === 'number') total = page.Total;
    const rows = Array.isArray(page.History) ? page.History : [];
    const todo = rows.map(h => h?.MatchID ?? '').filter(id => /^[\w-]{1,64}$/.test(id) && !known.has(id) && (failed[id] ?? 0) < MAX_FETCH_ATTEMPTS);

    let finished = true;
    for (let i = 0; i < todo.length; i += IMPORT_PARALLEL) {
      if (Date.now() - started >= budgetMs) { finished = false; break; }
      const batch = todo.slice(i, i + IMPORT_PARALLEL);
      const results = await Promise.all(batch.map(id => fetchMatch(ctx, id).then(raw => ({ id, raw }), (e: unknown) => ({ id, error: String(e) }))));
      for (const r of results) {
        if ('error' in r) {
          if (r.error.includes('HTTP 429')) rateLimited = true;
          else failed[r.id] = (failed[r.id] ?? 0) + 1;
          continue;
        }
        const summary = summarize(r.raw, ctx.puuid);
        found[r.id] = summary ? { ...summary, id: r.id, noRaw: true } : unreadable(r.id);
        known.add(r.id);
        added += 1;
      }
      if (rateLimited) { finished = false; break; }
    }
    if (!finished) break;
    cursor += rows.length;
    if (rows.length < HISTORY_PAGE || (total !== null && cursor >= total)) done = true;
  }

  // A regular sync may have written meanwhile (the cron runs both; the app can too): merge into a
  // fresh read rather than overwrite it with the copy loaded minutes ago.
  const latest = await loadStore();
  for (const [id, summary] of Object.entries(found)) {
    // A match a sync stored in full meanwhile keeps its version.
    if (!latest.summaries[id] || latest.summaries[id].lite) latest.summaries[id] = summary;
    latest.index.ids.push(id);
  }
  if (added > 0) {
    const at = (id: string) => latest.summaries[id]?.at ?? 0;
    latest.index.ids = [...new Set(latest.index.ids)].sort((a, b) => at(b) - at(a));
    latest.index.updatedAt = Date.now();
    await Promise.all([writeJson('matches/index.json', latest.index), writeJson('matches/summaries.json', latest.summaries)]);
  }
  const base = latest.state ?? state ?? { lastSync: 0, puuid: ctx.puuid, rank: { tier: 0, rr: 0, wins: 0, games: 0 }, rr: [] };
  await writeJson('stats-sync.json', { ...base, failed: { ...base.failed, ...failed }, historyTotal: total ?? undefined, deep: { cursor, done, at: Date.now() } } satisfies SyncState);
  const imported = latest.index.ids.filter(id => latest.summaries[id] && !latest.summaries[id].lite && !latest.summaries[id].unreadable).length;
  return { added, imported, total, done, rateLimited };
}

/** Sync without building the view. The daily cron uses it to deepen the history unattended. */
export async function syncStats(maxNew: number) {
  const { index, summaries, state } = await loadStore();
  const result = await syncOnce(index, summaries, state, maxNew);
  return { added: result.added, stored: index.ids.length, caughtUp: result.state.caughtUp === true };
}

/* ---------- community archive (Henrik) ---------- */

interface ArchivedMatch {
  meta?: { id?: string; map?: { id?: string }; mode?: string; started_at?: string; season?: { id?: string } };
  stats?: {
    team?: string; tier?: number; score?: number; kills?: number; deaths?: number; assists?: number;
    character?: { id?: string };
    shots?: { head?: number; body?: number; leg?: number };
    damage?: { made?: number; received?: number };
  };
  teams?: { red?: number; blue?: number };
}

const ARCHIVE_QUEUES: Record<string, string> = { spikerush: 'spikerush', teamdeathmatch: 'hurm', escalation: 'ggteam', replication: 'onefa', snowballfight: 'snowball', custom: '' };

/** One archive record as a totals-only summary. Null when it lacks what the numbers depend on. */
function fromArchive(m: ArchivedMatch): StoredSummary | null {
  const id = m?.meta?.id;
  const at = Date.parse(m?.meta?.started_at ?? '');
  const st = m?.stats;
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || !Number.isFinite(at) || !st) return null;

  const blue = num(m.teams?.blue);
  const red = num(m.teams?.red);
  const rounds = blue + red;
  if (rounds <= 0) return null;
  const mine = st.team?.toLowerCase() === 'blue' ? blue : red;
  const theirs = rounds - mine;
  const mode = (m.meta?.mode ?? '').toLowerCase().replace(/[^a-z]/g, '');
  // The archive's docs show a per-round score where Riot gives the match total; accept either.
  const score = num(st.score);

  return {
    id, at,
    mapId: m.meta?.map?.id ?? '',
    queueId: ARCHIVE_QUEUES[mode] ?? mode,
    agentId: st.character?.id ?? '',
    won: mine === theirs ? null : mine > theirs,
    scoreAlly: mine, scoreEnemy: theirs,
    kills: num(st.kills), deaths: num(st.deaths), assists: num(st.assists),
    score: score / rounds < 45 ? score * rounds : score,
    rounds,
    damage: num(st.damage?.made), taken: num(st.damage?.received),
    head: num(st.shots?.head), body: num(st.shots?.body), leg: num(st.shots?.leg),
    kast: null,
    v: SUMMARY_VERSION, lite: true,
    seasonId: m.meta?.season?.id ?? '',
    tier: num(st.tier),
  };
}

/**
 * Adds matches Riot no longer serves from the community archive, as totals-only summaries.
 * The archive only holds matches someone once requested, so it can be patchy or empty.
 * Best effort: returns how many were added, and never throws.
 */
async function importArchive(ctx: RiotSession, puuid: string, index: MatchIndex, summaries: Summaries): Promise<number | null> {
  const key = process.env.HENRIK_API_KEY;
  if (!key) return null;
  try {
    const url = `https://api.henrikdev.xyz/valorant/v1/by-puuid/stored-matches/${encodeURIComponent(ctx.region)}/${encodeURIComponent(puuid)}`;
    const res = await fetch(url, { headers: { Authorization: key }, cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: ArchivedMatch[] };
    let added = 0;
    const indexed = new Set(index.ids);
    for (const m of Array.isArray(body?.data) ? body.data : []) {
      const lite = fromArchive(m);
      // A match we hold in full always wins over the archive's totals — including one whose
      // summary is still waiting to be rebuilt, which the index knows about and `summaries` doesn't.
      if (!lite || summaries[lite.id] || indexed.has(lite.id)) continue;
      summaries[lite.id] = lite;
      index.ids.push(lite.id);
      added += 1;
    }
    return added;
  } catch {
    return null;
  }
}

/** Rebuilds summaries that are missing or predate SUMMARY_VERSION out of the match details we kept. */
async function backfill(ids: string[], summaries: Summaries, puuid: string): Promise<boolean> {
  // Totals-only summaries have no stored match to rebuild from; they stay as they are.
  // Summaries with no stored match behind them (archive totals, backfilled matches) can't be rebuilt; they stay.
  const stale = ids.filter(id => summaries[id]?.v !== SUMMARY_VERSION && !summaries[id]?.lite && !summaries[id]?.noRaw).slice(0, MAX_BACKFILL);
  if (stale.length === 0 || !puuid) return false;
  for (let i = 0; i < stale.length; i += 10) {
    await Promise.all(stale.slice(i, i + 10).map(async id => {
      const raw = await readJson<RawMatch>(`matches/${id}.json`);
      summaries[id] = { ...(summarize(raw, puuid) ?? unreadable(id)), id };
    }));
  }
  return true;
}

/**
 * Riot's match details arrive with every name blank, so names come from the name service,
 * once per player, and are kept. Best effort: with no session the stored ones still apply.
 */
async function resolveNames(raw: RawMatch | null): Promise<Map<string, string>> {
  const players = Array.isArray(raw?.players) ? raw.players : [];
  const names = new Map<string, string>();
  for (const p of players) if (p?.subject && p.gameName) names.set(p.subject, `${p.gameName}#${p.tagLine ?? ''}`);

  const stored = (await readJson<Record<string, string>>(NAMES_KEY).catch(() => null)) ?? {};
  const unknown: string[] = [];
  for (const p of players) {
    if (!p?.subject || names.has(p.subject)) continue;
    if (stored[p.subject]) names.set(p.subject, stored[p.subject]);
    else unknown.push(p.subject);
  }
  if (unknown.length === 0) return names;

  try {
    const found = (await getRiotIds(await riotContext(), unknown)).filter(f => f?.Subject && f.GameName && unknown.includes(f.Subject));
    if (found.length === 0) return names;
    for (const f of found) {
      stored[f.Subject] = `${f.GameName}#${f.TagLine ?? ''}`;
      names.set(f.Subject, stored[f.Subject]);
    }
    // Oldest first out; object keys keep insertion order.
    const keys = Object.keys(stored);
    for (const k of keys.slice(0, Math.max(keys.length - MAX_NAMES, 0))) delete stored[k];
    await writeJson(NAMES_KEY, stored);
  } catch {
    // No session, or the name service is down: agents' names stand in until next time.
  }
  return names;
}

/** Players whose names we've resolved — everyone met in a stored match — matching `query`. */
export async function searchKnownPlayers(query: string, limit = 8): Promise<{ puuid: string; name: string }[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const stored = (await readJson<Record<string, string>>(NAMES_KEY).catch(() => null)) ?? {};
  const hits = Object.entries(stored).filter(([, name]) => typeof name === 'string' && name.toLowerCase().includes(q));
  // An exact Riot ID first, then names that start with the query.
  const score = (name: string) => (name.toLowerCase() === q ? 0 : name.toLowerCase().startsWith(q) ? 1 : 2);
  return hits.sort((a, b) => score(a[1]) - score(b[1]) || a[1].localeCompare(b[1])).slice(0, limit).map(([puuid, name]) => ({ puuid, name }));
}

/** Trimmed match detail for the match sheet: both scoreboards plus the round-by-round score. */
export async function getMatch(id: string, viewer?: string): Promise<MatchDetail> {
  const [stored, state] = await Promise.all([readJson<RawMatch>(`matches/${id}.json`), readJson<SyncState>('stats-sync.json')]);
  // A match tells us nothing about which player is "you", hence the stored puuid.
  // `viewer` shows it from someone else's side, for matches opened from their profile.
  let as = viewer ?? state?.puuid;
  let raw = stored;
  if (!raw || !as) {
    const ctx = await riotContext();
    as ??= ctx.puuid;
    if (!raw) {
      raw = slimMatch(await fetchMatch(ctx, id));
      await writeJson(`matches/${id}.json`, raw);
    }
  } else if ('kills' in raw) {
    // Stored before matches were slimmed: shrink it now that it's in hand. Best effort.
    raw = slimMatch(raw);
    await writeJson(`matches/${id}.json`, raw).catch(() => {});
  }
  return buildDetail(id, raw, as, await resolveNames(raw));
}

/* ---------- view building ---------- */

const queueKey = (s: StoredSummary) => s.queueId || 'custom';

async function buildOverview(ids: string[], summaries: Summaries, state: SyncState | null, problem: StatsOverview['problem'], filter: { queue?: string; act?: string; who?: Subject }): Promise<StatsOverview> {
  const wanted = filter.queue;
  const assets = await getAssets();
  const current = state?.rank ?? { tier: 0, rr: 0, wins: 0, games: 0 };

  const rrPoints = (state?.rr ?? []).filter(p => p && typeof p === 'object');
  const rrById = new Map(rrPoints.filter(p => p.id).map(p => [p.id, p]));

  // Ordered here, not by the index: the index is sorted at sync time, before a missing summary is rebuilt.
  const everything = ids.map(id => summaries[id]).filter((s): s is StoredSummary => Boolean(s) && !s.unreadable).sort((x, y) => y.at - x.at);
  const perAct = new Map<string, number>();
  for (const s of everything) if (s.seasonId) perAct.set(s.seasonId, (perAct.get(s.seasonId) ?? 0) + 1);
  // Riot only serves recent matches, but its season summary remembers every act: list them all.
  const seasons = state?.seasons ?? {};
  const actIds = new Set([...perAct.keys(), ...Object.keys(seasons)]);
  const acts = [...actIds]
    .map(id => ({ id, games: perAct.get(id) ?? 0, played: num(seasons[id]?.games), current: id === assets.actId, ...assets.act(id) }))
    .sort((a, b) => b.start - a.start)
    .map(a => ({ id: a.id, name: a.name, games: a.games, played: a.played, current: a.current }));
  // The act being played is what the numbers usually mean; "all" is there for the long view.
  const act = filter.act && (filter.act === 'all' || actIds.has(filter.act)) ? filter.act : assets.actId && actIds.has(assets.actId) ? assets.actId : 'all';

  const best = Object.entries(seasons).sort((a, b) => assets.ladder(assets.tier(b[1].top, b[0]).name) - assets.ladder(assets.tier(a[1].top, a[0]).name))[0];
  const peak = best && best[1].top > 0 ? { tierName: assets.tier(best[1].top, best[0]).name, icon: assets.tier(best[1].top, best[0]).icon, act: assets.act(best[0]).name } : null;
  const past = act !== 'all' && act !== assets.actId ? seasons[act] : undefined;
  const all = act === 'all' ? everything : everything.filter(s => s.seasonId === act);
  const counts = new Map<string, number>();
  for (const s of all) counts.set(queueKey(s), (counts.get(queueKey(s)) ?? 0) + 1);
  const queues = [...counts].map(([id, games]) => ({ id, name: modeName(id === 'custom' ? '' : id), games })).sort((a, b) => b.games - a.games);
  // Ranked is what the numbers are usually wanted for; deathmatch would drown it out in a mix.
  const queue = wanted && (wanted === 'all' || counts.has(wanted)) ? wanted : counts.has('competitive') ? 'competitive' : 'all';
  const rows = queue === 'all' ? all : all.filter(s => queueKey(s) === queue);

  const recent: MatchSummary[] = rows.slice(0, MAX_LISTED).map(s => {
    const map = assets.map(s.mapId);
    const agent = assets.agent(s.agentId);
    const shots = s.head + s.body + s.leg;
    const rr = rrById.get(s.id);
    return {
      id: s.id,
      at: s.at,
      map: map.name,
      mapArt: map.art,
      mode: modeName(s.queueId),
      agent: agent.name,
      agentIcon: agent.icon,
      won: s.won,
      scoreAlly: s.scoreAlly,
      scoreEnemy: s.scoreEnemy,
      kills: s.kills,
      deaths: s.deaths,
      assists: s.assists,
      acs: round(div(s.score, s.rounds)),
      adr: round(div(s.damage, s.rounds)),
      hs: round(div(s.head, shots) * 100, 1),
      rr: rr ? rr.delta : null,
      ddDelta: round(div(s.damage - num(s.taken), s.rounds)),
      place: typeof s.place === 'number' ? s.place : null,
      tierIcon: s.tier ? assets.tier(s.tier, s.seasonId).icon : null,
      multi: num(s.multi),
      aces: num(s.aces),
      clutches: num(s.clutches),
      highKast: num(s.kast) >= HIGH_KAST,
      lite: s.lite === true,
    };
  });

  const sum = (pick: (s: StoredSummary) => number | undefined) => rows.reduce((a, s) => a + num(pick(s)), 0);
  const kills = sum(s => s.kills);
  const deaths = sum(s => s.deaths);
  const assists = sum(s => s.assists);
  const rounds = sum(s => s.rounds);
  const head = sum(s => s.head);
  const body = sum(s => s.body);
  const leg = sum(s => s.leg);
  const kastRows = rows.filter(s => typeof s.kast === 'number');
  // What only round-by-round data can tell is counted over the matches that have it.
  const full = rows.filter(s => !s.lite);
  const fullSum = (pick: (s: StoredSummary) => number | undefined) => full.reduce((a, s) => a + num(pick(s)), 0);
  const careerActs = Object.values(seasons);

  const weaponKills = new Map<string, number>();
  for (const s of rows) for (const [id, n] of Object.entries(s.weapons ?? {})) weaponKills.set(id, (weaponKills.get(id) ?? 0) + num(n));

  const rank = past ?? current;
  const tier = assets.tier(rank.tier, past ? act : undefined);
  const roundsWon = sum(s => s.scoreAlly);

  return {
    rank: { tier: rank.tier, tierName: tier.name, icon: tier.icon, rr: rank.rr, wins: rank.wins, games: rank.games },
    peak,
    detailed: rows.length > 0,
    history: filter.who ? null : {
      total: state?.historyTotal ?? null,
      imported: everything.filter(s => !s.lite).length,
      done: state?.deep?.done === true,
    },
    // The chart shows the last 20; the full record stays server-side for the coach.
    rrHistory: rrPoints.slice(0, 50).map(p => ({ at: p.at, delta: p.delta, tier: p.tier, map: assets.map(p.mapId).name })),
    recent,
    totals: {
      matches: rows.length,
      wins: rows.filter(s => s.won === true).length,
      losses: rows.filter(s => s.won === false).length,
      kd: round(deaths > 0 ? kills / deaths : kills, 2),
      kad: round(deaths > 0 ? (kills + assists) / deaths : kills + assists, 2),
      acs: round(div(sum(s => s.score), rounds)),
      adr: round(div(sum(s => s.damage), rounds)),
      hs: round(div(head, head + body + leg) * 100, 1),
      kast: kastRows.length ? round(div(kastRows.reduce((a, s) => a + (s.kast ?? 0), 0), kastRows.length)) : null,
      kills,
      deaths,
      assists,
      kpr: round(div(kills, rounds), 2),
      ddDelta: round(div(sum(s => s.damage) - sum(s => s.taken), rounds)),
      firstKills: fullSum(s => s.fk),
      firstDeaths: fullSum(s => s.fd),
      multiKills: fullSum(s => s.multi),
      aces: fullSum(s => s.aces),
      clutches: fullSum(s => s.clutches),
      flawless: fullSum(s => s.flawless),
      mvps: full.filter(s => s.place === 1).length,
      detailed: full.length,
      roundWin: round(div(roundsWon, roundsWon + sum(s => s.scoreEnemy)) * 100, 1),
      playtime: sum(s => s.length),
    },
    career: careerActs.length ? { games: careerActs.reduce((a, x) => a + x.games, 0), wins: careerActs.reduce((a, x) => a + x.wins, 0), acts: careerActs.length } : null,
    byRole: breakdown(rows, s => assets.role(s.agentId)),
    accuracy: { head, body, leg },
    weapons: [...weaponKills]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, n]) => ({ id, name: assets.weapon(id).name, icon: assets.weapon(id).icon, kills: n })),
    queues,
    queue,
    acts,
    act,
    subject: { puuid: state?.puuid ?? filter.who?.puuid ?? '', name: state?.name ?? null, self: !filter.who },
    byAgent: breakdown(rows, s => assets.agent(s.agentId)),
    byMap: breakdown(rows, s => assets.map(s.mapId)),
    syncedAt: num(state?.lastSync),
    problem,
    coach: buildCoach({ summaries: everything, rr: rrPoints, seasons, rank: current, assets }),
  };
}

function breakdown(rows: StoredSummary[], label: (s: StoredSummary) => { name?: string; icon?: string | null; art?: string | null }): Breakdown[] {
  const groups = new Map<string, { icon: string | null; rows: StoredSummary[] }>();
  for (const s of rows) {
    const l = label(s);
    const key = l.name ?? 'Unknown';
    const group = groups.get(key);
    if (group) group.rows.push(s);
    else groups.set(key, { icon: l.icon ?? l.art ?? null, rows: [s] });
  }
  return [...groups]
    .map(([key, g]) => {
      const kills = g.rows.reduce((a, s) => a + s.kills, 0);
      const deaths = g.rows.reduce((a, s) => a + s.deaths, 0);
      return {
        key,
        icon: g.icon,
        games: g.rows.length,
        wins: g.rows.filter(s => s.won === true).length,
        kd: round(deaths > 0 ? kills / deaths : kills, 2),
        acs: round(div(g.rows.reduce((a, s) => a + s.score, 0), g.rows.reduce((a, s) => a + s.rounds, 0))),
        adr: round(div(g.rows.reduce((a, s) => a + s.damage, 0), g.rows.reduce((a, s) => a + s.rounds, 0))),
        hs: round(div(g.rows.reduce((a, s) => a + s.head, 0), g.rows.reduce((a, s) => a + s.head + s.body + s.leg, 0)) * 100, 1),
        ddDelta: round(div(g.rows.reduce((a, s) => a + s.damage - num(s.taken), 0), g.rows.reduce((a, s) => a + s.rounds, 0))),
      };
    })
    .sort((a, b) => b.games - a.games || b.acs - a.acs);
}

async function buildDetail(id: string, raw: RawMatch | null, puuid: string, names: Map<string, string>): Promise<MatchDetail> {
  const assets = await getAssets();
  const info = raw?.matchInfo;
  const map = assets.map(info?.mapId ?? '');
  const players = (Array.isArray(raw?.players) ? raw.players : []).filter(p => !p?.isObserver);
  const me = players.find(p => p?.subject === puuid);
  const rawTeams = Array.isArray(raw?.teams) ? raw.teams : [];
  const myTeamId = me?.teamId ?? rawTeams[0]?.teamId ?? '';
  const roundList = Array.isArray(raw?.roundResults) ? raw.roundResults : [];
  const teamOf = teamsOf(players);
  const tallies = new Map(players.map(p => [p?.subject ?? '', tallyRounds(roundList, p?.subject ?? '', teamOf)]));

  const row = (p: NonNullable<RawMatch['players']>[number]): ScoreRow => {
    const key = p?.subject ?? '';
    const agent = assets.agent(p?.characterId ?? '');
    const tier = assets.tier(num(p?.competitiveTier));
    const t = tallies.get(key)!;
    const rounds = num(p?.stats?.roundsPlayed);
    const name = names.get(key);
    return {
      puuid: key,
      name: name ?? agent.name,
      named: Boolean(name),
      agent: agent.name,
      agentIcon: agent.icon,
      tierName: tier.name,
      tierIcon: tier.icon,
      acs: round(div(num(p?.stats?.score), rounds)),
      kills: num(p?.stats?.kills),
      deaths: num(p?.stats?.deaths),
      assists: num(p?.stats?.assists),
      adr: round(div(t.damage, rounds)),
      hs: round(div(t.head, t.head + t.body + t.leg) * 100, 1),
      fb: t.fk,
      fd: t.fd,
      mk: t.multi,
      kast: t.kast,
      ddDelta: round(div(t.damage - t.taken, rounds)),
      you: key === puuid && key !== '',
    };
  };

  const teamIds = [...new Set(players.map(p => p?.teamId ?? ''))];
  const teams = teamIds
    .map(teamId => {
      const team = rawTeams.find(t => t?.teamId === teamId);
      return {
        id: teamId,
        ally: teamId === myTeamId,
        won: typeof team?.won === 'boolean' ? team.won : null,
        rounds: teamScore(team),
        players: players.filter(p => (p?.teamId ?? '') === teamId).map(row).sort((a, b) => b.acs - a.acs),
      };
    })
    .sort((a, b) => Number(b.ally) - Number(a.ally));

  const mine = rawTeams.find(t => t?.teamId === myTeamId);
  const others = rawTeams.filter(t => t?.teamId !== myTeamId).map(teamScore);

  const myTally = me ? tallies.get(puuid) : undefined;
  let ally = 0;
  let enemy = 0;
  const rounds = roundList.map((r, i) => {
    const wonByAlly = r?.winningTeam ? r.winningTeam === myTeamId : null;
    if (wonByAlly === true) ally += 1;
    else if (wonByAlly === false) enemy += 1;
    return {
      n: i + 1, ally, enemy, wonByAlly,
      // A round that ran out the clock has no code of its own.
      code: r?.roundResultCode || (/timer/i.test(r?.roundResult ?? '') ? 'Time' : ''),
      ceremony: (r?.roundCeremony ?? '').replace(/^Ceremony/, '').replace(/^Default$/, ''),
      kills: myTally?.perRound[i]?.kills ?? 0,
      died: myTally?.perRound[i]?.died ?? false,
    };
  });

  const duels = players
    .filter(p => p?.subject && (p.teamId ?? '') !== myTeamId && me)
    .map(p => {
      const d = myTally?.duels[p.subject!] ?? { kills: 0, deaths: 0 };
      return { puuid: p.subject!, name: names.get(p.subject!) ?? assets.agent(p.characterId ?? '').name, agentIcon: assets.agent(p.characterId ?? '').icon, ...d };
    })
    .sort((a, b) => b.kills + b.deaths - (a.kills + a.deaths));

  return {
    id: info?.matchId ?? id,
    at: num(info?.gameStartMillis),
    map: map.name,
    mapArt: map.art,
    mode: modeName(info?.queueID ?? info?.queueId ?? ''),
    durationMs: num(info?.gameLengthMillis),
    won: typeof mine?.won === 'boolean' ? mine.won : null,
    scoreAlly: teamScore(mine),
    scoreEnemy: others.length ? Math.max(...others) : 0,
    teams,
    rounds,
    duels,
  };
}
