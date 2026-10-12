// The Stats tab's Coach view: an MMR read and what to play, keep and fix, from stored matches.
// Riot never shows MMR, so it's read from what it moves: how much RR a win earns against what
// a loss costs, and the ranks of the players matchmaking puts you with.
// Pure: everything comes in as arguments, so each rule is testable on its own.
import type { Assets, PeerStats, RrPoint, StoredSummary } from './stats';

export interface CoachPick { name: string; icon: string | null; games: number; winRate: number; acs: number; kd: number }

export interface CoachNote { title: string; detail: string; tip: string }

export interface Coach {
  /** Ranked matches this is read from, and how many of them have round-by-round data. */
  sample: { matches: number; detailed: number };
  mmr: {
    /** Ranked games the RR numbers cover. */
    games: number;
    wins: number;
    losses: number;
    /** Average RR a win earns and a loss costs (as a positive number). */
    avgWin: number | null;
    avgLoss: number | null;
    /** Share of games (0–100) you need to win to hold your rank. */
    breakEven: number | null;
    winRate: number | null;
    /** RR per game at that win rate, and games to the next rank at that pace (null unless climbing). */
    perGame: number | null;
    toNext: number | null;
    /** What the RR gap says about MMR against rank. Null with too few games to tell. */
    verdict: 'above' | 'even' | 'below' | null;
    /** The average rank of your lobbies, and how many tiers that sits above (+) or below (−) yours. */
    lobby: { tierName: string; icon: string | null; games: number; vsRank: number } | null;
  };
  /** Final rank of every act played, oldest first. */
  acts: { id: string; name: string; tierName: string; icon: string | null; peakName: string; peakIcon: string | null; wins: number; games: number }[];
  focusAgents: CoachPick[];
  dropAgents: CoachPick[];
  /** Best map first, each with the agent that has done best on it. */
  maps: { name: string; art: string | null; games: number; winRate: number; best: CoachPick | null }[];
  guns: { name: string; icon: string | null; category: string; rounds: number; kpr: number; roundWin: number; survival: number }[];
  /** One line per class of gun where one clearly beats the other. */
  gunPicks: string[];
  strengths: CoachNote[];
  fixes: CoachNote[];
}

// Matches the agent, map and lobby reads use: recent enough to be how you play now.
export const COACH_MATCHES = 100;
// RR moves the MMR read uses. Gains drift as MMR settles, so older ones say less.
const RR_GAMES = 30;
// Ranked games with at least this many wins and losses before the RR gap means anything.
const MIN_EACH = 3;
// RR gap (win minus loss) past which MMR is read as above or below rank.
const GAP = 3;
// Win rates are pulled toward your overall rate by this many games' worth, so a 3-0 agent
// doesn't outrank a 30-20 one. The fewer games, the stronger the pull.
const PRIOR = 5;
// Rounds held before a gun is judged, and before two guns of a class are compared.
const GUN_ROUNDS = 10;
const GUN_COMPARE = 15;
// A kills-a-round lead worth calling out.
const GUN_EDGE = 0.08;
// From Immortal up, ranks are set by leaderboard RR rather than 100 a tier.
const IMMORTAL = 24;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const div = (a: number, b: number) => (b > 0 ? a / b : 0);
const round = (n: number, places = 0) => (Number.isFinite(n) ? Number(n.toFixed(places)) : 0);
const pct = (a: number, b: number) => round(div(a, b) * 100);

interface Input {
  /** Every stored summary, any order and mode; only ranked ones are read. */
  summaries: StoredSummary[];
  /** Ranked RR moves, any order. */
  rr: RrPoint[];
  seasons: Record<string, { tier: number; rr: number; wins: number; games: number; top: number }>;
  rank: { tier: number; rr: number };
  assets: Assets;
}

export function buildCoach({ summaries, rr, seasons, rank, assets }: Input): Coach {
  const ranked = summaries
    .filter(s => s && !s.unreadable && s.queueId === 'competitive')
    .sort((a, b) => b.at - a.at)
    .slice(0, COACH_MATCHES);
  const detailed = ranked.filter(s => !s.lite && s.rounds > 0);

  return {
    sample: { matches: ranked.length, detailed: detailed.length },
    mmr: readMmr(ranked, rr, rank, assets),
    acts: Object.entries(seasons)
      .sort((a, b) => assets.act(a[0]).start - assets.act(b[0]).start)
      .map(([id, x]) => {
        const now = assets.tier(x.tier, id);
        const peak = assets.tier(x.top, id);
        return { id, name: assets.act(id).name, tierName: now.name, icon: now.icon, peakName: peak.name, peakIcon: peak.icon, wins: x.wins, games: x.games };
      }),
    ...agentPicks(ranked, assets),
    maps: mapPicks(ranked, assets),
    ...gunRead(detailed, assets),
    ...notes(detailed),
  };
}

/* ---------- MMR ---------- */

function readMmr(ranked: StoredSummary[], rr: RrPoint[], rank: Input['rank'], assets: Assets): Coach['mmr'] {
  const won = new Map(ranked.map(s => [s.id, s.won]));
  // Placements and draws move nothing, or move RR by performance alone: neither says much.
  const moves = [...rr]
    .filter(p => p && p.id && num(p.delta) !== 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, RR_GAMES)
    // A stored match settles win or loss (a draw is neither); otherwise the sign of the move does.
    .map(p => ({ delta: num(p.delta), win: won.has(p.id) ? won.get(p.id) : p.delta > 0 }))
    .filter(m => (m.win === true && m.delta > 0) || (m.win === false && m.delta < 0));
  const gains = moves.filter(m => m.win).map(m => m.delta);
  const losses = moves.filter(m => !m.win).map(m => -m.delta);

  const enough = gains.length >= MIN_EACH && losses.length >= MIN_EACH;
  const avgWin = gains.length ? round(div(gains.reduce((a, n) => a + n, 0), gains.length), 1) : null;
  const avgLoss = losses.length ? round(div(losses.reduce((a, n) => a + n, 0), losses.length), 1) : null;
  const winRate = moves.length ? div(gains.length, moves.length) : null;
  const perGame = enough && winRate !== null ? round(winRate * avgWin! - (1 - winRate) * avgLoss!, 1) : null;
  const gap = enough ? avgWin! - avgLoss! : null;

  // Matchmaking pairs you by MMR, so the ranks around you are a second, independent read.
  const lobbies = ranked.filter(s => num(s.lobby) > 0 && num(s.tier) > 0).slice(0, RR_GAMES);
  const lobbyTier = div(lobbies.reduce((a, s) => a + num(s.lobby), 0), lobbies.length);
  const ownTier = div(lobbies.reduce((a, s) => a + num(s.tier), 0), lobbies.length);
  const lobbyRank = lobbies.length ? assets.tier(Math.round(lobbyTier)) : null;

  return {
    games: moves.length,
    wins: gains.length,
    losses: losses.length,
    avgWin,
    avgLoss,
    breakEven: enough ? pct(avgLoss!, avgWin! + avgLoss!) : null,
    winRate: winRate === null ? null : round(winRate * 100),
    perGame,
    toNext: perGame !== null && perGame > 0 && rank.tier > 0 && rank.tier < IMMORTAL ? Math.ceil(Math.max(100 - rank.rr, 1) / perGame) : null,
    verdict: gap === null ? null : gap >= GAP ? 'above' : gap <= -GAP ? 'below' : 'even',
    lobby: lobbyRank ? { tierName: lobbyRank.name, icon: lobbyRank.icon, games: lobbies.length, vsRank: round(lobbyTier - ownTier, 1) } : null,
  };
}

/* ---------- agents and maps ---------- */

function group(rows: StoredSummary[], key: (s: StoredSummary) => string) {
  const out = new Map<string, StoredSummary[]>();
  for (const s of rows) {
    const k = key(s);
    if (k) out.set(k, [...(out.get(k) ?? []), s]);
  }
  return out;
}

const record = (rows: StoredSummary[]) => ({ wins: rows.filter(s => s.won === true).length, decided: rows.filter(s => s.won !== null).length });

/** A win rate pulled toward `base` by `prior` games' worth: small samples can't top the list on luck. */
const shrunk = (wins: number, decided: number, base: number, prior = PRIOR) => (wins + prior * base) / (decided + prior);

function pick(rows: StoredSummary[], name: string, icon: string | null): CoachPick {
  const { wins, decided } = record(rows);
  const kills = rows.reduce((a, s) => a + s.kills, 0);
  const deaths = rows.reduce((a, s) => a + s.deaths, 0);
  return {
    name, icon, games: rows.length,
    winRate: pct(wins, decided),
    acs: round(div(rows.reduce((a, s) => a + s.score, 0), rows.reduce((a, s) => a + s.rounds, 0))),
    kd: round(deaths > 0 ? kills / deaths : kills, 2),
  };
}

function agentPicks(ranked: StoredSummary[], assets: Assets): Pick<Coach, 'focusAgents' | 'dropAgents'> {
  const all = record(ranked);
  if (all.decided < 10) return { focusAgents: [], dropAgents: [] };
  const base = div(all.wins, all.decided);
  // Grouped by name: the archive and Riot don't spell every id the same way.
  const scored = [...group(ranked, s => assets.agent(s.agentId).name)]
    .map(([name, rows]) => {
      const { wins, decided } = record(rows);
      return { score: shrunk(wins, decided, base), rows, pick: pick(rows, name, assets.agent(rows[0].agentId).icon) };
    })
    .filter(a => a.rows.length >= 3);

  const focus = scored.filter(a => a.score >= base).sort((a, b) => b.score - a.score).slice(0, 3);
  const drop = scored
    .filter(a => a.rows.length >= 4 && a.score <= base - 0.03 && !focus.includes(a))
    .sort((a, b) => a.score - b.score)
    .slice(0, 2);
  return { focusAgents: focus.map(a => a.pick), dropAgents: drop.map(a => a.pick) };
}

function mapPicks(ranked: StoredSummary[], assets: Assets): Coach['maps'] {
  // The archive names a map by uuid and Riot by asset path, so the same map is grouped by its name.
  return [...group(ranked, s => assets.map(s.mapId).name)]
    .filter(([, rows]) => rows.length >= 2)
    .map(([name, rows]) => {
      const { wins, decided } = record(rows);
      const base = div(wins, decided);
      const agents = [...group(rows, s => assets.agent(s.agentId).name)]
        .filter(([, a]) => a.length >= 2)
        .map(([agent, a]) => ({ agent, rows: a, score: shrunk(record(a).wins, record(a).decided, base, 3) }))
        .sort((a, b) => b.score - a.score || b.rows.length - a.rows.length);
      const best = agents[0] ? pick(agents[0].rows, agents[0].agent, assets.agent(agents[0].rows[0].agentId).icon) : null;
      return { name, art: assets.map(rows[0].mapId).art, games: rows.length, winRate: pct(wins, decided), best };
    })
    .sort((a, b) => b.winRate - a.winRate || b.games - a.games);
}

/* ---------- guns ---------- */

function gunRead(detailed: StoredSummary[], assets: Assets): Pick<Coach, 'guns' | 'gunPicks'> {
  const totals = new Map<string, [number, number, number, number]>();
  for (const s of detailed) {
    for (const [id, g] of Object.entries(s.guns ?? {})) {
      if (!Array.isArray(g)) continue;
      const t = totals.get(id) ?? [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) t[i] += num(g[i]);
      totals.set(id, t);
    }
  }
  const guns = [...totals]
    .filter(([, [rounds]]) => rounds >= GUN_ROUNDS)
    .map(([id, [rounds, kills, won, died]]) => ({
      ...assets.weapon(id),
      rounds,
      kpr: round(div(kills, rounds), 2),
      roundWin: pct(won, rounds),
      survival: pct(rounds - died, rounds),
    }))
    .sort((a, b) => b.rounds - a.rounds);

  const gunPicks: string[] = [];
  for (const category of new Set(guns.map(g => g.category))) {
    const [first, second] = guns.filter(g => g.category === category && g.rounds >= GUN_COMPARE).sort((a, b) => b.kpr - a.kpr);
    if (first && second && first.kpr - second.kpr >= GUN_EDGE) {
      gunPicks.push(`${first.name} over ${second.name}: ${first.kpr.toFixed(2)} vs ${second.kpr.toFixed(2)} kills a round, ${first.roundWin}% vs ${second.roundWin}% of rounds won`);
    }
  }
  return { guns: guns.slice(0, 10), gunPicks };
}

/* ---------- strengths and fixes ---------- */

function notes(detailed: StoredSummary[]): Pick<Coach, 'strengths' | 'fixes'> {
  const strengths: (CoachNote & { weight: number })[] = [];
  const fixes: (CoachNote & { weight: number })[] = [];
  const withPeers = detailed.filter(s => s.peers && s.rounds > 0);

  if (withPeers.length >= 5) {
    const rounds = withPeers.reduce((a, s) => a + s.rounds, 0);
    const you = {
      acs: div(withPeers.reduce((a, s) => a + s.score, 0), rounds),
      kpr: div(withPeers.reduce((a, s) => a + s.kills, 0), rounds),
      dpr: div(withPeers.reduce((a, s) => a + s.deaths, 0), rounds),
      adr: div(withPeers.reduce((a, s) => a + s.damage, 0), rounds),
      hs: pct(withPeers.reduce((a, s) => a + s.head, 0), withPeers.reduce((a, s) => a + s.head + s.body + s.leg, 0)),
      fk: div(withPeers.reduce((a, s) => a + num(s.fk), 0), rounds),
      fd: div(withPeers.reduce((a, s) => a + num(s.fd), 0), rounds),
      kast: div(withPeers.reduce((a, s) => a + num(s.kast) * s.rounds, 0), rounds),
    };
    // The lobby's numbers, weighted by rounds so a long match counts for more.
    const lobby = (k: keyof PeerStats) => div(withPeers.reduce((a, s) => a + num(s.peers![k]) * s.rounds, 0), rounds);
    const peer = { acs: lobby('acs'), kpr: lobby('kpr'), dpr: lobby('dpr'), adr: lobby('adr'), hs: lobby('hs'), fk: lobby('fk'), fd: lobby('fd'), kast: lobby('kast') };
    const over = `over ${withPeers.length} ranked matches`;

    const kd = div(you.kpr, you.dpr);
    const lobbyKd = div(peer.kpr, peer.dpr);
    const kdGap = div(kd - lobbyKd, lobbyKd);
    if (Math.abs(kdGap) >= 0.1) {
      (kdGap > 0 ? strengths : fixes).push({
        weight: Math.abs(kdGap),
        title: kdGap > 0 ? 'You win your fights' : 'You lose more fights than your lobby',
        detail: `${kd.toFixed(2)} K/D against a lobby average of ${lobbyKd.toFixed(2)}, ${over}.`,
        tip: kdGap > 0 ? 'Keep taking the duels you take now.' : 'Take fights you can be traded in: stay near a teammate and let utility go first.',
      });
    }

    const adrGap = div(you.adr - peer.adr, peer.adr);
    if (Math.abs(adrGap) >= 0.1) {
      (adrGap > 0 ? strengths : fixes).push({
        weight: Math.abs(adrGap),
        title: adrGap > 0 ? 'High damage output' : 'Low damage output',
        detail: `${Math.round(you.adr)} damage a round against ${Math.round(peer.adr)} for your lobbies.`,
        tip: adrGap > 0 ? 'Your damage opens rounds up for the team.' : 'Get involved earlier: shoot first at contact, and use damaging utility before a fight.',
      });
    }

    const hsGap = you.hs - peer.hs;
    if (Math.abs(hsGap) >= 3) {
      (hsGap > 0 ? strengths : fixes).push({
        weight: Math.abs(hsGap) / 20,
        title: hsGap > 0 ? 'Sharp aim' : 'Headshot rate below your lobby',
        detail: `${you.hs}% of your hits land on the head, against ${Math.round(peer.hs)}% for everyone else.`,
        tip: hsGap > 0 ? 'Your crosshair placement is paying off.' : 'Keep your crosshair at head height as you move, and burst instead of spraying past a few bullets.',
      });
    }

    // Dying first is the costliest thing in a round: the team plays it a player down.
    const entryGap = you.fd - peer.fd;
    if (you.fd > peer.fd * 1.2 && entryGap >= 0.02 && you.fk <= you.fd) {
      fixes.push({
        weight: div(entryGap, peer.fd),
        title: 'You die first too often',
        detail: `First to die in ${Math.round(you.fd * 100)}% of rounds (lobby ${Math.round(peer.fd * 100)}%), with ${Math.round(you.fk * 100)}% first kills.`,
        tip: 'Stop dry-peeking. Wait for a flash or recon before taking the first fight, or let your entry go first and trade.',
      });
    } else if (you.fk > peer.fk * 1.2 && you.fk > you.fd) {
      strengths.push({
        weight: div(you.fk - peer.fk, peer.fk),
        title: 'You open rounds well',
        detail: `First kill in ${Math.round(you.fk * 100)}% of rounds against ${Math.round(peer.fk * 100)}% for your lobbies, and first death in only ${Math.round(you.fd * 100)}%.`,
        tip: 'Opening kills win rounds. Keep taking early fights with util behind you.',
      });
    }

    const kastGap = you.kast - peer.kast;
    if (Math.abs(kastGap) >= 4) {
      (kastGap > 0 ? strengths : fixes).push({
        weight: Math.abs(kastGap) / 30,
        title: kastGap > 0 ? 'Useful in most rounds' : 'Too many rounds with no impact',
        detail: `KAST ${Math.round(you.kast)}% against ${Math.round(peer.kast)}% for your lobbies: the share of rounds you got a kill or assist, survived, or were traded.`,
        tip: kastGap > 0 ? 'Staying useful every round adds up.' : 'Play closer to teammates so your deaths get traded, and use utility for assists when you can’t get the kill.',
      });
    }
  }

  // Sides and pistols are in every detailed match, peers or not.
  const atk = detailed.reduce((a, s) => [a[0] + num(s.sides?.atk?.[0]), a[1] + num(s.sides?.atk?.[1])], [0, 0]);
  const def = detailed.reduce((a, s) => [a[0] + num(s.sides?.def?.[0]), a[1] + num(s.sides?.def?.[1])], [0, 0]);
  if (atk[1] >= 40 && def[1] >= 40) {
    const a = pct(atk[0], atk[1]);
    const d = pct(def[0], def[1]);
    if (Math.abs(a - d) >= 8) {
      const weak = a < d ? 'attack' : 'defense';
      fixes.push({
        weight: Math.abs(a - d) / 30,
        title: `Weaker on ${weak}`,
        detail: `You win ${a}% of attack rounds and ${d}% of defense rounds.`,
        tip: weak === 'attack'
          ? 'On attack, group up and hit a site together with utility instead of trickling in one at a time.'
          : 'On defense, don’t take the same angle every round, and fall back for a retake instead of dying alone.',
      });
    }
  }

  const pistol = detailed.reduce((a, s) => [a[0] + num(s.pistol?.[0]), a[1] + num(s.pistol?.[1])], [0, 0]);
  if (pistol[1] >= 10) {
    const rate = pct(pistol[0], pistol[1]);
    if (rate <= 40) fixes.push({ weight: (50 - rate) / 30, title: 'Pistol rounds', detail: `You win ${rate}% of pistol rounds (${pistol[0]} of ${pistol[1]}).`, tip: 'Pistol rounds decide the next two. Buy light armor with a Classic, or a Ghost, and play together.' });
    else if (rate >= 60) strengths.push({ weight: (rate - 50) / 30, title: 'Strong pistol rounds', detail: `You win ${rate}% of pistol rounds (${pistol[0]} of ${pistol[1]}).`, tip: 'A won pistol round sets up the next two.' });
  }

  const tidy = (list: (CoachNote & { weight: number })[]) => list.sort((a, b) => b.weight - a.weight).map(n => ({ title: n.title, detail: n.detail, tip: n.tip }));
  return { strengths: tidy(strengths), fixes: tidy(fixes) };
}
