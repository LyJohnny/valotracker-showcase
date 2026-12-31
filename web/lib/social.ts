// Turns raw chat presences into what the Friends tab shows.
// The 2026 presence payload nests state under matchPresenceData / playerPresenceData,
// unlike the older flat format most community docs describe.
import { fetchSocial, type Friend, type Presence } from './xmpp';
import { riotContext } from './shop';

export interface FriendStatus {
  puuid: string;
  name: string;
  tag: string;
  note?: string;
  online: boolean;
  /** menus | queue | pregame | ingame | away | offline */
  state: string;
  label: string;
  map: string | null;
  mapArt: string | null;
  mode: string | null;
  score: [number, number] | null;
  /** How far through the match they are, 0-1, for modes with a known win target. */
  progress: number | null;
  matchPoint: boolean;
  partySize: number | null;
  tier: number | null;
  tierName: string | null;
  tierIcon: string | null;
  level: number | null;
}

interface MatchPresence {
  sessionLoopState?: string;
  partyOwnerMatchScoreAllyTeam?: number;
  partyOwnerMatchScoreEnemyTeam?: number;
  matchMap?: string;
  queueId?: string;
  provisioningFlow?: string;
  gameScoreType?: string;
}

interface PartyPresence {
  partyState?: string;
  partyOwnerMatchScoreAllyTeam?: number;
  partyOwnerMatchScoreEnemyTeam?: number;
  partyOwnerMatchMap?: string;
  queueId?: string;
  partySize?: number;
  partyOwnerSessionLoopState?: string;
}

interface PlayerPresence {
  competitiveTier?: number;
  accountLevel?: number;
}

// First to this many rounds/points wins, so we can show how close a match is.
const WIN_TARGET: Record<string, number> = {
  competitive: 13,
  unrated: 13,
  swiftplay: 5,
  spikerush: 4,
  deathmatch: 40,
  ggteam: 9,
  hurm: 100,
  newmap: 13,
  premier: 13,
};

const MODE_NAMES: Record<string, string> = {
  competitive: 'Competitive',
  unrated: 'Unrated',
  swiftplay: 'Swiftplay',
  spikerush: 'Spike Rush',
  deathmatch: 'Deathmatch',
  ggteam: 'Escalation',
  hurm: 'Team Deathmatch',
  onefa: 'Replication',
  premier: 'Premier',
  '': 'Custom',
};

export interface MapInfo { displayName: string; mapUrl: string; listViewIcon: string | null; splash: string | null }
interface TierInfo { tier: number; tierName: string; smallIcon: string | null }

let mapsMemo: { at: number; value: Promise<MapInfo[]> } | null = null;
let tiersMemo: { at: number; value: Promise<Map<number, TierInfo>> } | null = null;

function maps() {
  if (!mapsMemo || Date.now() - mapsMemo.at > 12 * 3600_000) {
    mapsMemo = {
      at: Date.now(),
      value: fetch('https://valorant-api.com/v1/maps').then(r => r.json()).then(j => j.data as MapInfo[]).catch(() => []),
    };
  }
  return mapsMemo.value;
}

// The last entry is the current ranked season's tier set.
function tiers() {
  if (!tiersMemo || Date.now() - tiersMemo.at > 12 * 3600_000) {
    tiersMemo = {
      at: Date.now(),
      value: fetch('https://valorant-api.com/v1/competitivetiers')
        .then(r => r.json())
        .then(j => {
          const sets = j.data as { tiers: TierInfo[] }[];
          return new Map((sets[sets.length - 1]?.tiers ?? []).map(t => [t.tier, t]));
        })
        .catch(() => new Map<number, TierInfo>()),
    };
  }
  return tiersMemo.value;
}

const firstNumber = (...values: unknown[]) => values.find((v): v is number => typeof v === 'number' && Number.isFinite(v));
const firstString = (...values: unknown[]) => values.find((v): v is string => typeof v === 'string' && v !== '');

export function describe(presence: Presence | undefined, mapList: MapInfo[]) {
  const data = (presence?.data ?? {}) as Record<string, unknown>;
  const match = (data.matchPresenceData ?? {}) as MatchPresence;
  const party = (data.partyPresenceData ?? {}) as PartyPresence;
  const player = (data.playerPresenceData ?? {}) as PlayerPresence;

  const loop = match.sessionLoopState ?? party.partyOwnerSessionLoopState ?? '';
  const queue = (firstString(match.queueId, party.queueId, data.queueId) ?? '').toLowerCase();
  const mode = MODE_NAMES[queue] ?? (queue ? queue : null);
  const mapPath = firstString(match.matchMap, party.partyOwnerMatchMap, data.matchMap) ?? '';
  const map = mapList.find(m => m.mapUrl === mapPath) ?? null;
  // The live score sat at the top level in the older flat payload; the nested one moved fields into
  // the party/match blocks. Read whichever is there, so a format change can't hide the score again.
  const ally = firstNumber(party.partyOwnerMatchScoreAllyTeam, match.partyOwnerMatchScoreAllyTeam, data.partyOwnerMatchScoreAllyTeam);
  const enemy = firstNumber(party.partyOwnerMatchScoreEnemyTeam, match.partyOwnerMatchScoreEnemyTeam, data.partyOwnerMatchScoreEnemyTeam);
  const score: [number, number] | null = loop === 'INGAME' && typeof ally === 'number' ? [ally, enemy ?? 0] : null;

  const target = WIN_TARGET[queue];
  const lead = score ? Math.max(score[0], score[1]) : 0;
  const progress = score && target ? Math.min(lead / target, 1) : null;

  let state = 'offline';
  let label = 'Offline';
  if (presence) {
    if (loop === 'INGAME') {
      state = 'ingame';
      label = score ? `${mode ?? 'Match'} · ${score[0]}–${score[1]}` : `In a ${mode ?? 'match'}`;
    } else if (loop === 'PREGAME') {
      state = 'pregame';
      label = 'Agent select';
    } else if (party.partyState === 'MATCHMAKING') {
      state = 'queue';
      label = `In queue · ${mode ?? ''}`.trim();
    } else {
      state = data.isIdle ? 'away' : 'menus';
      label = data.isIdle ? 'Away' : 'In menus';
    }
  }

  return {
    online: Boolean(presence),
    state,
    label,
    map: map?.displayName ?? null,
    mapArt: map?.listViewIcon ?? map?.splash ?? null,
    mode,
    score,
    progress,
    matchPoint: Boolean(score && target && lead === target - 1),
    partySize: (party.partySize as number) ?? (data.partySize as number) ?? null,
    tier: player.competitiveTier ?? null,
    level: player.accountLevel ?? null,
  };
}

/** Friends with their current status, online ones first. */
export async function getFriends(): Promise<{ friends: FriendStatus[]; fetchedAt: number }> {
  const ctx = await riotContext();
  const [snapshot, mapList, tierList] = await Promise.all([
    fetchSocial(ctx, { announce: true, listenMs: 3000 }),
    maps(),
    tiers(),
  ]);
  const presences = new Map(snapshot.presences.map(p => [p.puuid, p]));

  const friends = snapshot.friends.map((friend: Friend) => {
    const status = describe(presences.get(friend.puuid), mapList);
    const tier = status.tier ? tierList.get(status.tier) : undefined;
    return {
      puuid: friend.puuid,
      name: friend.name,
      tag: friend.tag,
      note: friend.note,
      ...status,
      tierName: tier?.tierName ?? null,
      tierIcon: tier?.smallIcon ?? null,
    };
  });

  const rank: Record<string, number> = { ingame: 0, pregame: 1, queue: 2, menus: 3, away: 4, offline: 5 };
  friends.sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
  return { friends, fetchedAt: Date.now() };
}
