'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Breakdown, MatchDetail, MatchSummary, StatsOverview } from '@/lib/stats';
import type { UserState } from './App';
import CoachView from './CoachView';
import MatchSheet from './MatchSheet';
import RefreshButton from './RefreshButton';
import { peek, recall, remember } from '@/lib/fresh';
import type { PlayerTarget } from './PlayerSheet';

// v3: the payload gained fields (coach) the old cached copy doesn't have.
const CACHE_KEY = 'vshop:stats:v3';
const QUEUE_KEY = 'vshop:stats-queue';
const PAGE = 30;
const SPARK_POINTS = 20;

type View = 'overview' | 'coach' | 'matches' | 'breakdown';
const VIEWS: { key: View; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'coach', label: 'MMR & Coach' },
  { key: 'matches', label: 'Matches' },
  { key: 'breakdown', label: 'Agents · Maps · Weapons' },
];

function ago(t: number) {
  const mins = Math.floor((Date.now() - t) / 60_000);
  if (!t || mins < 0) return '';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const outcome = (won: boolean | null) => (won === true ? 'win' : won === false ? 'loss' : 'draw');
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Cumulative RR over the last 20 ranked matches, one coloured segment per match. */
function Sparkline({ history }: { history: StatsOverview['rrHistory'] }) {
  const points = history.slice(0, SPARK_POINTS).reverse();
  if (points.length < 2) return null;

  const series = [0];
  for (const p of points) series.push(series[series.length - 1] + p.delta);
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const x = (i: number) => (i / (series.length - 1)) * 100;
  const y = (v: number) => 30 - ((v - min) / span) * 28;

  return (
    <svg className="stat-spark" viewBox="0 0 100 32" preserveAspectRatio="none" role="img" aria-label={`Rank rating change over the last ${points.length} matches`}>
      <line className="stat-spark-base" x1="0" x2="100" y1={y(0)} y2={y(0)} vectorEffect="non-scaling-stroke" />
      {points.map((p, i) => (
        <line
          key={`${p.at}-${i}`}
          className={p.delta >= 0 ? 'up' : 'down'}
          x1={x(i)}
          y1={y(series[i])}
          x2={x(i + 1)}
          y2={y(series[i + 1])}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

function Headline({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat-figure">
      <b>{value}</b>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </div>
  );
}

/** Where the shots landed: a figure shaded by share, beside the counts. */
function Accuracy({ accuracy }: { accuracy: StatsOverview['accuracy'] }) {
  const total = accuracy.head + accuracy.body + accuracy.leg;
  if (total === 0) return null;
  const parts = [
    { key: 'head', label: 'Head', hits: accuracy.head },
    { key: 'body', label: 'Body', hits: accuracy.body },
    { key: 'leg', label: 'Legs', hits: accuracy.leg },
  ].map(part => ({ ...part, share: part.hits / total }));
  const shade = (share: number) => ({ fill: 'var(--red)', fillOpacity: 0.15 + share * 0.85 });

  return (
    <section>
      <div className="section-head"><h2 className="display">Accuracy</h2></div>
      <div className="panel stat-accuracy">
        <svg viewBox="0 0 60 120" aria-hidden>
          <circle cx="30" cy="14" r="11" style={shade(parts[0].share)} />
          <path d="M14 30h32l6 38h-9l-3-22v26H20V46l-3 22H8z" style={shade(parts[1].share)} />
          <path d="M20 76h9v40h-9zM31 76h9v40h-9z" style={shade(parts[2].share)} />
        </svg>
        <div className="stat-accuracy-rows">
          {parts.map(part => (
            <div key={part.key}>
              <span>{part.label}</span>
              <b>{(part.share * 100).toFixed(1)}%</b>
              <em>{part.hits.toLocaleString()} hits</em>
              <i aria-hidden><i style={{ width: `${part.share * 100}%` }} /></i>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const hours = (ms: number) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.round(ms / 60_000)}m`);

function Overview({ stats, onView }: { stats: StatsOverview; onView: (view: View) => void }) {
  const { rank, totals: t, recent, rrHistory } = stats;
  const pips = recent.slice(0, SPARK_POINTS);
  const viewing = stats.acts.find(a => a.id === stats.act);
  // RR movement only describes the act being played.
  const live = !viewing || viewing.current;
  const last = live ? rrHistory[0] : undefined;
  const playlist = stats.queues.find(q => q.id === stats.queue)?.name ?? 'All modes';
  const scope = viewing ? viewing.name : 'All acts';
  // Archive matches carry totals only, so the round-level tiles say how many matches they cover.
  const partial = t.detailed < t.matches ? `in ${t.detailed} of ${t.matches} matches` : undefined;

  // Two columns on a wide screen, as tracker sites lay a profile out. On a phone the two groups
  // dissolve (display: contents) and `order` keeps the headline numbers right under the rating.
  return (
    <div className="stat-layout">
      <div className="stat-side">
      <section style={{ order: 1 }}>
        <div className="stat-rank panel">
          <div className="stat-rank-badge">
            {rank.icon ? <img src={rank.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-rank-empty" aria-hidden />}
          </div>
          <div className="stat-rank-text">
            <span className="eyebrow">{live ? 'Current rating' : `${scope} · final rating`}</span>
            <h2 className="display">{rank.tierName}</h2>
            <div className="stat-rr">
              <b>{rank.rr}</b>
              <span>/ 100 RR</span>
              {last && <em className={last.delta >= 0 ? 'up' : 'down'}>{signed(last.delta)} last game</em>}
            </div>
            <div className="stat-rr-bar" aria-hidden>
              <span style={{ width: `${Math.max(0, Math.min(rank.rr, 100))}%` }} />
            </div>
            <p className="result-count">
              {rank.wins} W · {Math.max(rank.games - rank.wins, 0)} L {live ? 'this act' : 'that act'}
              {rank.games > 0 && ` · ${pct(rank.wins, rank.games)}% win rate`}
            </p>
            {stats.peak && (
              <p className="stat-peak">
                {stats.peak.icon && <img src={stats.peak.icon} alt="" loading="lazy" decoding="async" />}
                <span>Peak rating</span> <b>{stats.peak.tierName}</b> <small>{stats.peak.act}</small>
              </p>
            )}
          </div>
        </div>
      </section>

      <div style={{ order: 3 }}>{stats.detailed && <Accuracy accuracy={stats.accuracy} />}</div>
      <div style={{ order: 5 }}><BreakdownList title="Roles" rows={stats.byRole} /></div>
      <div style={{ order: 7 }}><BreakdownList title="Top Maps" rows={stats.byMap.slice(0, 3)} onMore={() => onView('breakdown')} /></div>
      <div style={{ order: 8 }}><WeaponList weapons={stats.weapons.slice(0, 4)} /></div>
      </div>

      <div className="stat-main">
      <section style={{ order: 2 }}>
        <div className="section-head stat-scope">
          <h2 className="display">{scope} <i>{playlist} overview</i></h2>
          <span className="countdown">
            <strong>{t.matches} {t.matches === 1 ? 'match' : 'matches'}</strong>
            {t.playtime > 0 && <small>{hours(t.playtime)} playtime</small>}
          </span>
        </div>

        {!viewing && stats.career && (
          <p className="stat-career">
            <b>{stats.career.games.toLocaleString()}</b> ranked games · <b>{stats.career.wins.toLocaleString()}</b> wins · <b>{pct(stats.career.wins, stats.career.games)}%</b> across {stats.career.acts} {stats.career.acts === 1 ? 'act' : 'acts'}
            <small>Riot&apos;s own career record. The numbers below cover the {t.matches} {t.matches === 1 ? 'match' : 'matches'} that could be recovered.</small>
          </p>
        )}

        {!stats.detailed && (
          <div className="notice">
            {viewing && viewing.played > 0
              ? <>No round-by-round stats for <b>{scope}</b>. Riot only serves your most recent matches, and none from this act were stored. The rating and {viewing.played}-game record above come from Riot&apos;s own season summary.</>
              : <>No {playlist.toLowerCase()} matches stored for {scope} yet.</>}
          </div>
        )}

        {stats.detailed && (
          <>
            <div className="stat-hero">
              <Headline label="Damage / Round" value={String(t.adr)} />
              <Headline label="K/D Ratio" value={t.kd.toFixed(2)} />
              <Headline label="Headshot %" value={`${t.hs}%`} />
              <Headline label="Win %" value={`${pct(t.wins, t.wins + t.losses)}%`} sub={`${t.wins}W – ${t.losses}L`} />
            </div>
            {pips.length > 0 && (
              <div className="stat-pips" aria-label="Recent results, newest first">
                {pips.map(m => <span key={m.id} className={`stat-pip ${outcome(m.won)}`} title={`${m.map} · ${m.scoreAlly}-${m.scoreEnemy}`} />)}
              </div>
            )}
            <div className="stat-figures stat-grid">
              <Headline label="ACS" value={String(t.acs)} />
              {t.kast !== null && <Headline label="KAST" value={`${t.kast}%`} sub={partial} />}
              <Headline label="DDΔ / Round" value={signed(t.ddDelta)} />
              <Headline label="Kills" value={t.kills.toLocaleString()} />
              <Headline label="Deaths" value={t.deaths.toLocaleString()} />
              <Headline label="Assists" value={t.assists.toLocaleString()} />
              <Headline label="KAD Ratio" value={t.kad.toFixed(2)} />
              <Headline label="Kills / Round" value={t.kpr.toFixed(2)} />
              <Headline label="Round Win %" value={`${t.roundWin}%`} />
              <Headline label="First Bloods" value={String(t.firstKills)} sub={partial ?? `${t.firstDeaths} first deaths`} />
              <Headline label="Multi-kills" value={String(t.multiKills)} sub={partial ?? '3+ in a round'} />
              <Headline label="Aces" value={String(t.aces)} sub={partial} />
              <Headline label="Clutches" value={String(t.clutches)} sub={partial} />
              <Headline label="Flawless" value={String(t.flawless)} sub={partial ?? 'team rounds'} />
              <Headline label="Match MVPs" value={String(t.mvps)} sub={partial} />
            </div>
          </>
        )}
      </section>

      {live && rrHistory.length > 1 && (
        <section style={{ order: 4 }}>
          <div className="section-head">
            <h2 className="display">RR Trend</h2>
            <span className="countdown"><small>last {Math.min(rrHistory.length, SPARK_POINTS)} ranked</small></span>
          </div>
          <div className="panel stat-spark-wrap"><Sparkline history={rrHistory} /></div>
        </section>
      )}

      <div style={{ order: 6 }}><BreakdownList title="Top Agents" rows={stats.byAgent.slice(0, 5)} onMore={() => onView('breakdown')} /></div>
      </div>
    </div>
  );
}

const PLACE = ['MVP', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

function MatchRow({ match, onOpen }: { match: MatchSummary; onOpen: (id: string) => void }) {
  return (
    <button className={`match-row ${outcome(match.won)}`} onClick={() => onOpen(match.id)} disabled={match.lite} title={match.lite ? 'Totals only — Riot no longer serves this match' : undefined}>
      <span className="match-art">
        {match.mapArt && <img src={match.mapArt} alt="" loading="lazy" decoding="async" />}
        {match.agentIcon && <img className="match-agent" src={match.agentIcon} alt={match.agent} loading="lazy" decoding="async" />}
      </span>
      <span className="match-text">
        <span className="match-map">
          {match.map}
          {match.place !== null && PLACE[match.place - 1] && <i className={match.place === 1 ? 'match-place mvp' : 'match-place'}>{PLACE[match.place - 1]}</i>}
        </span>
        <span className="match-meta">{match.mode} · {ago(match.at)}{match.lite && ' · totals only'}</span>
      </span>
      <span className="match-score">
        <b>{match.scoreAlly}<i>-</i>{match.scoreEnemy}</b>
        {match.rr !== null && <em className={match.rr >= 0 ? 'up' : 'down'}>{signed(match.rr)} RR</em>}
      </span>
      <span className="match-kda">
        <b>{match.kills} / {match.deaths} / {match.assists}</b>
        <em>{(match.deaths > 0 ? match.kills / match.deaths : match.kills).toFixed(2)} K/D · {match.acs} ACS · {match.hs}% HS · {signed(match.ddDelta)} DDΔ</em>
      </span>
      {(match.aces > 0 || match.multi > 0 || match.clutches > 0 || match.highKast) && (
        <span className="match-badges">
          {match.aces > 0 && <i className="gold">Ace{match.aces > 1 && ` ×${match.aces}`}</i>}
          {match.multi - match.aces > 0 && <i>3K+{match.multi - match.aces > 1 && ` ×${match.multi - match.aces}`}</i>}
          {match.clutches > 0 && <i className="gold">Clutch{match.clutches > 1 && ` ×${match.clutches}`}</i>}
          {match.highKast && <i>High KAST</i>}
        </span>
      )}
    </button>
  );
}

const dayKey = (t: number) => new Date(t).toLocaleDateString('en-CA');
function dayLabel(t: number) {
  const today = dayKey(Date.now());
  if (dayKey(t) === today) return 'Today';
  if (dayKey(t) === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
  return new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Matches under a heading per day, each with that day's record — a session at a glance. */
function MatchDays({ matches, onOpen }: { matches: MatchSummary[]; onOpen: (id: string) => void }) {
  const days: { key: string; at: number; matches: MatchSummary[] }[] = [];
  for (const m of matches) {
    const key = dayKey(m.at);
    const day = days.at(-1);
    if (day?.key === key) day.matches.push(m);
    else days.push({ key, at: m.at, matches: [m] });
  }
  return (
    <>
      {days.map(day => {
        const wins = day.matches.filter(m => m.won === true).length;
        const losses = day.matches.filter(m => m.won === false).length;
        const kills = day.matches.reduce((a, m) => a + m.kills, 0);
        const deaths = day.matches.reduce((a, m) => a + m.deaths, 0);
        const rr = day.matches.reduce((a, m) => a + (m.rr ?? 0), 0);
        return (
          <section key={day.key}>
            <div className="section-head match-day">
              <h2 className="display">{dayLabel(day.at)}</h2>
              <span className="countdown">
                <strong>{wins}W {losses}L</strong>
                <small>
                  {(deaths > 0 ? kills / deaths : kills).toFixed(2)} K/D
                  {day.matches.some(m => m.rr !== null) && <em className={rr >= 0 ? 'up' : 'down'}> · {signed(rr)} RR</em>}
                </small>
              </span>
            </div>
            <div className="match-list">{day.matches.map(m => <MatchRow key={m.id} match={m} onOpen={onOpen} />)}</div>
          </section>
        );
      })}
    </>
  );
}

function BreakdownList({ title, rows, onMore }: { title: string; rows: Breakdown[]; onMore?: () => void }) {
  if (rows.length === 0) return null;
  return (
    <section>
      <div className="section-head">
        <h2 className="display">{title}</h2>
        {onMore && <button className="stat-more" onClick={onMore}>See all</button>}
      </div>
      <div className="stat-bars">
        {rows.map(row => {
          const win = pct(row.wins, row.games);
          return (
            <div key={row.key} className="stat-bar">
              {row.icon ? <img src={row.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
              <span className="stat-bar-name">{row.key}</span>
              <span className="stat-bar-win">{win}%</span>
              <span className="stat-bar-nums">{row.games} played · {row.wins}W–{row.games - row.wins}L · {row.kd.toFixed(2)} K/D · {row.acs} ACS · {row.adr} ADR · {signed(row.ddDelta)} DDΔ</span>
              <span className="stat-bar-track" aria-hidden><span className={win >= 50 ? 'up' : 'down'} style={{ width: `${win}%` }} /></span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function WeaponList({ weapons }: { weapons: StatsOverview['weapons'] }) {
  if (weapons.length === 0) return null;
  const most = weapons[0].kills || 1;
  return (
    <section>
      <div className="section-head"><h2 className="display">Top Weapons</h2></div>
      <div className="stat-bars">
        {weapons.map(w => (
          <div key={w.id} className="stat-bar stat-weapon">
            {w.icon ? <img src={w.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
            <span className="stat-bar-name">{w.name}</span>
            <span className="stat-bar-win">{w.kills} kills</span>
            <span className="stat-bar-track" aria-hidden><span className="up" style={{ width: `${(w.kills / most) * 100}%` }} /></span>
          </div>
        ))}
      </div>
    </section>
  );
}

interface ImportStep { added: number; imported: number; total: number | null; done: boolean; rateLimited: boolean; error?: string }

/**
 * Your whole match history, pulled in a stretch at a time while this is open (each call runs
 * ~40s). Stops when you leave the tab, and carries on a little each day on its own regardless.
 */
function HistoryImport({ history, onFinished }: { history: NonNullable<StatsOverview['history']>; onFinished: () => void }) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ imported: number; total: number | null }>({ imported: history.imported, total: history.total });
  const [note, setNote] = useState<string | null>(null);
  const [finished, setFinished] = useState(history.done);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const run = useCallback(async () => {
    setRunning(true);
    setNote(null);
    while (alive.current) {
      let step: ImportStep;
      try {
        const res = await fetch('/api/stats/import', { method: 'POST' });
        step = await res.json();
        if (!res.ok) throw new Error(step.error ?? `HTTP ${res.status}`);
      } catch (e) {
        if (alive.current) setNote(`Stopped: ${e instanceof Error ? e.message : String(e)}. Tap to try again.`);
        break;
      }
      if (!alive.current) break;
      setProgress({ imported: step.imported, total: step.total });
      if (step.done) {
        setFinished(true);
        break;
      }
      if (step.rateLimited) {
        // Riot's own limit: a pause, then the same place again.
        setNote('Riot asked us to slow down — carrying on in a minute.');
        await new Promise(r => setTimeout(r, 60_000));
        if (alive.current) setNote(null);
      }
    }
    if (alive.current) {
      setRunning(false);
      onFinished();
    }
  }, [onFinished]);

  const { imported, total } = progress;
  const share = total ? Math.min(imported / total, 1) : 0;
  if (finished) {
    return <p className="stat-import-done">Full history imported · {imported.toLocaleString()} matches{total !== null && total > imported ? ` (Riot lists ${total.toLocaleString()}; the rest couldn't be read)` : ''}.</p>;
  }
  return (
    <section className="panel stat-import">
      <div>
        <b>{total !== null ? `${imported.toLocaleString()} of ${total.toLocaleString()} matches imported` : `${imported.toLocaleString()} matches imported`}</b>
        <span>
          {total !== null
            ? 'Riot still has the rest of your history. Importing it makes every act and "All acts" count all of them.'
            : 'Riot reports how long your history is on the next sync.'}
        </span>
      </div>
      {total !== null && <div className="stat-import-bar" aria-hidden><span style={{ width: `${share * 100}%` }} /></div>}
      {note && <p className="stat-import-note">{note}</p>}
      <button className="btn" onClick={run} disabled={running}>
        {running ? `Importing… ${Math.round(share * 100)}%` : 'Import full history'}
      </button>
      {running && <small>Keep this tab open to go faster. It also continues a stretch each day on its own.</small>}
    </section>
  );
}

/** Find a player: people from your matches and friends list as you type, anyone by full Riot ID. */
function PlayerSearch({ onPick }: { onPick: (player: PlayerTarget) => void }) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ puuid: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return;
    // Wait for a pause in typing, and drop answers to a query that has since changed.
    let stale = false;
    const timer = setTimeout(async () => {
      let friends: { puuid: string; name: string }[] = [];
      try {
        const cached = JSON.parse(localStorage.getItem('vshop:friends') ?? '{}') as { friends?: { puuid: string; name: string; tag: string }[] };
        friends = (cached.friends ?? []).map(f => ({ puuid: f.puuid, name: `${f.name}#${f.tag}` })).filter(f => f.name.toLowerCase().includes(q));
      } catch {}
      const met = await fetch(`/api/player?q=${encodeURIComponent(q)}`).then(r => r.json()).then((d: { players?: typeof friends }) => d.players ?? []).catch(() => []);
      if (stale) return;
      const seen = new Set<string>();
      setHits([...friends, ...met].filter(h => !seen.has(h.puuid) && seen.add(h.puuid)).slice(0, 8));
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [query]);

  const pick = (player: PlayerTarget) => {
    setQuery('');
    setHits([]);
    setError(null);
    onPick(player);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !query.trim()) return;
    if (!query.includes('#') && hits.length > 0) return pick({ puuid: hits[0].puuid, name: hits[0].name.split('#')[0] });
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/player', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ riotId: query }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Search failed');
      pick({ puuid: data.puuid, name: data.name, region: data.region });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const showing = query.trim().length >= 2 ? hits : [];
  return (
    <form className="stat-search" onSubmit={submit} role="search">
      <input type="search" placeholder="Find a player — name#tag" value={query} onChange={e => { setQuery(e.target.value); setError(null); }} aria-label="Find a player" autoCapitalize="none" autoCorrect="off" />
      <button className="btn" disabled={busy || !query.trim()}>{busy ? '…' : 'Find'}</button>
      {showing.length > 0 && (
        <ul className="stat-search-hits">
          {showing.map(h => (
            <li key={h.puuid}><button type="button" onClick={() => pick({ puuid: h.puuid, name: h.name.split('#')[0] })}>{h.name.split('#')[0]}<small>#{h.name.split('#')[1] ?? ''}</small></button></li>
          ))}
        </ul>
      )}
      {error && <p className="stat-search-error">{error}</p>}
    </form>
  );
}

/** Your numbers beside theirs, for the same act and playlist. Rates only — raw counts would just reward playing more. */
function Compare({ me, them }: { me: StatsOverview; them: StatsOverview }) {
  const per = (n: number, s: StatsOverview) => (s.totals.matches > 0 ? n / s.totals.matches : 0);
  const rows: { label: string; pick: (s: StatsOverview) => number | null; show?: (n: number) => string; lowerWins?: boolean }[] = [
    { label: 'Win %', pick: s => pct(s.totals.wins, s.totals.wins + s.totals.losses), show: n => `${n}%` },
    { label: 'K/D', pick: s => s.totals.kd, show: n => n.toFixed(2) },
    { label: 'ACS', pick: s => s.totals.acs },
    { label: 'Damage / round', pick: s => s.totals.adr },
    { label: 'Headshot %', pick: s => s.totals.hs, show: n => `${n}%` },
    { label: 'KAST', pick: s => s.totals.kast, show: n => `${n}%` },
    { label: 'DDΔ / round', pick: s => s.totals.ddDelta, show: signed },
    { label: 'Kills / round', pick: s => s.totals.kpr, show: n => n.toFixed(2) },
    { label: 'First bloods / match', pick: s => per(s.totals.firstKills, s), show: n => n.toFixed(1) },
    { label: 'First deaths / match', pick: s => per(s.totals.firstDeaths, s), show: n => n.toFixed(1), lowerWins: true },
    { label: 'Multi-kills / match', pick: s => per(s.totals.multiKills, s), show: n => n.toFixed(1) },
    { label: 'Clutches / match', pick: s => per(s.totals.clutches, s), show: n => n.toFixed(2) },
    { label: 'Match MVP %', pick: s => pct(s.totals.mvps, s.totals.matches), show: n => `${n}%` },
  ];
  const name = (s: StatsOverview, fallback: string) => s.subject.name?.split('#')[0] ?? fallback;

  return (
    <section>
      <table className="stat-compare">
        <thead>
          <tr>
            <th scope="col">{name(me, 'You')}<small>{me.rank.tierName} · {me.totals.matches} matches</small></th>
            <th scope="col" aria-label="Stat" />
            <th scope="col">{name(them, 'Them')}<small>{them.rank.tierName} · {them.totals.matches} matches</small></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const a = row.pick(me);
            const b = row.pick(them);
            const show = (n: number | null) => (n === null ? '—' : (row.show ?? String)(n));
            // No winner without both numbers, or on a tie.
            const lead = a === null || b === null || a === b ? 0 : (a > b) !== Boolean(row.lowerWins) ? -1 : 1;
            return (
              <tr key={row.label}>
                <td className={lead < 0 ? 'lead' : ''}>{show(a)}</td>
                <th scope="row">{row.label}</th>
                <td className={lead > 0 ? 'lead' : ''}>{show(b)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(me.totals.matches < 5 || them.totals.matches < 5) && <p className="footnote">Fewer than 5 matches on one side — treat this as a first impression.</p>}
    </section>
  );
}

/** Tracker-style stats for the linked account: rank, recent matches and per-agent/map splits. */
export default function StatsTab({ user, subject, onExit }: { user: UserState; subject: PlayerTarget | null; onExit: () => void }) {
  // Starts from what this profile showed last time, so coming back to it paints once, already full.
  const lastKey = `stats:last:${subject?.puuid ?? 'me'}`;
  const [stats, setStats] = useState<StatsOverview | null>(() => peek<StatsOverview>(lastKey));
  const [error, setError] = useState<{ message: string; relinkNeeded: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View>('overview');
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // Match details never change, so one fetch per match per session is enough.
  const details = useRef(new Map<string, MatchDetail>());

  const [shown, setShown] = useState(PAGE);
  const queue = useRef<string | null>(null);
  const act = useRef<string | null>(null);
  const [comparing, setComparing] = useState(Boolean(subject?.compare));
  const [mine, setMine] = useState<StatsOverview | null>(null);

  const hasData = useRef(false);
  useEffect(() => { hasData.current = stats !== null; }, [stats]);

  // Loads you didn't start (mount, return from background, timers) run silently while there's
  // something on screen: indicators are for waits you'd notice, not for checks behind the scenes.
  const load = useCallback(async (refresh = false, quiet = false) => {
    // The server only asks Riot every five minutes; a view seen in the last minute is shown as is,
    // which also makes flipping between acts and playlists instant the second time.
    const key = `stats:${subject?.puuid ?? 'me'}:${queue.current ?? ''}:${act.current ?? ''}`;
    const kept = refresh ? null : recall<StatsOverview>(key, 60_000);
    if (kept) {
      setStats(kept);
      remember(lastKey, kept);
      setError(null);
      return true;
    }
    if (!quiet) setLoading(true);
    let ok = true;
    try {
      const query = new URLSearchParams();
      if (refresh) query.set('refresh', '1');
      if (queue.current) query.set('queue', queue.current);
      if (act.current) query.set('act', act.current);
      if (subject) {
        query.set('puuid', subject.puuid);
        if (subject.region) query.set('region', subject.region);
      }
      const res = await fetch(`/api/stats?${query}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError({ message: data.error, relinkNeeded: Boolean(data.relinkNeeded) });
        return false;
      } else {
        setStats(data as StatsOverview);
        remember(key, data);
        remember(lastKey, data);
        setError(null);
        ok = !data.problem;
        // Only your own default view is worth an instant paint next time.
        if (!subject && !act.current) try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
      }
    } catch {
      setError({ message: subject ? 'Offline — could not load this player.' : 'Offline — showing the stats saved on this device.', relinkNeeded: false });
      return false;
    } finally {
      setLoading(false);
    }
    return ok;
  }, [subject, lastKey]);

  useEffect(() => {
    try {
      const cached = subject ? null : localStorage.getItem(CACHE_KEY);
      // Instant paint from the last payload; localStorage isn't readable during SSR.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached && !peek(lastKey)) setStats(JSON.parse(cached));
      queue.current = localStorage.getItem(QUEUE_KEY);
    } catch {}
    load(false, hasData.current);
  }, [load, subject, lastKey]);

  // An installed app resumes where it was left: pick up matches played in the meantime.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && load(false, hasData.current);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Your side of a comparison follows whatever act and playlist their view settled on.
  const theirQueue = stats?.queue;
  const theirAct = stats?.act;
  useEffect(() => {
    if (!subject || !comparing || !theirQueue || !theirAct) return;
    let stale = false;
    fetch(`/api/stats?${new URLSearchParams({ queue: theirQueue, act: theirAct })}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: StatsOverview | null) => !stale && setMine(d))
      .catch(() => {});
    return () => { stale = true; };
  }, [subject, comparing, theirQueue, theirAct]);

  const pickAct = useCallback((id: string) => {
    act.current = id;
    setShown(PAGE);
    load();
  }, [load]);

  const pickQueue = useCallback((id: string) => {
    queue.current = id;
    setShown(PAGE);
    try { localStorage.setItem(QUEUE_KEY, id); } catch {}
    load();
  }, [load]);

  const openMatch = useCallback(async (id: string) => {
    setOpenId(id);
    const cached = details.current.get(id);
    setDetail(cached ?? null);
    if (cached) return;
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/stats/match/${id}${subject ? `?as=${subject.puuid}` : ''}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as MatchDetail;
        details.current.set(id, data);
        setDetail(data);
      }
    } catch {}
    setDetailLoading(false);
  }, [subject]);

  const closeMatch = useCallback(() => {
    setOpenId(null);
    setDetail(null);
  }, []);

  const problem = error ?? stats?.problem;
  const riotId = subject
    ? stats?.subject.name ?? subject.name ?? 'Player'
    : user.account?.gameName ? `${user.account.gameName}#${user.account.tagLine ?? ''}` : null;
  const viewing = stats?.acts.find(a => a.id === stats.act);

  return (
    <main className="wrap">
      {/* The same sticky bar as every other tab: iOS blurs bare content at the top edge of an installed app. */}
      <header className="topbar">
        <h1 className="display">Stats</h1>
<RefreshButton onRefresh={() => load(true)} busy={loading} label="Refresh stats" what="Stats" updatedAt={stats?.syncedAt} />
      </header>
      {loading && <div className="loadbar" role="progressbar" aria-label="Loading stats" />}

      {/* Whose profile this is, as large as the page allows: the first thing tracker sites answer. */}
      <div className="stat-profile">
        <span className="eyebrow">{subject ? 'Viewing another player' : 'Your profile'}</span>
        <h2 className="display">{riotId ? riotId.split('#')[0] : 'Player'}{riotId?.includes('#') && <i>#{riotId.split('#')[1]}</i>}</h2>
        {subject && (
          <div className="stat-profile-actions">
            <button className={comparing ? 'chip active' : 'chip'} onClick={() => setComparing(c => !c)} aria-pressed={comparing}>Compare with me</button>
            <button className="chip" onClick={onExit}>← My stats</button>
          </div>
        )}
      </div>

      <PlayerSearch onPick={user.openPlayer} />

      {problem && (
        <div className={`notice ${problem.relinkNeeded ? 'notice-red' : ''}`}>
          {problem.relinkNeeded
            ? <>Riot sign-in expired. On your PC run <code>npm run link</code> in the <code>web</code> folder, then refresh.</>
            : problem.message}
        </div>
      )}

      {!stats && !problem && <p className="loading">{subject ? 'Pulling their recent matches from Riot…' : 'Loading stats…'}</p>}

      {stats && (
        <>
          <div className="chips stat-views">
            {VIEWS.map(v => (
              <button key={v.key} className={view === v.key ? 'chip active' : 'chip'} onClick={() => setView(v.key)} aria-pressed={view === v.key}>
                {v.label}
              </button>
            ))}
          </div>

          {/* The coach reads recent ranked matches whatever is picked, so the pickers would only mislead there. */}
          {view !== 'coach' && <div className="stat-act">
            <label htmlFor="stat-act">Act</label>
            <select id="stat-act" value={stats.act} onChange={e => pickAct(e.target.value)} disabled={loading}>
              <option value="all">All acts · {stats.acts.reduce((a, x) => a + x.games, 0)} matches</option>
              {stats.acts.map(a => (
                <option key={a.id} value={a.id}>{a.name}{a.current ? ' (current)' : ''} · {a.games > 0 ? `${a.games} matches` : `${a.played} ranked games, summary only`}</option>
              ))}
            </select>
            <small>
              {!viewing ? 'Every stored match, whatever the act' : viewing.current ? 'The act being played now' : viewing.games > 0 ? 'A past act' : "A past act — Riot's season summary only"}
            </small>
          </div>}

          {stats.history && <HistoryImport history={stats.history} onFinished={() => load(true)} />}

          {view !== 'coach' && stats.queues.length > 1 && (
            <div className="chips stat-queues" aria-label="Playlist">
              {[{ id: 'all', name: 'All', games: stats.queues.reduce((a, q) => a + q.games, 0) }, ...stats.queues].map(q => (
                <button key={q.id} className={stats.queue === q.id ? 'chip active' : 'chip'} onClick={() => pickQueue(q.id)} aria-pressed={stats.queue === q.id}>
                  {q.name} <small>{q.games}</small>
                </button>
              ))}
            </div>
          )}

          {subject && comparing && (mine ? <Compare me={mine} them={stats} /> : <p className="loading">Loading your side…</p>)}

          {/* Dimmed while a switch of act or playlist loads, so the old numbers don't pass for the new. */}
          <div className={loading ? 'is-stale' : undefined}>
          {view === 'overview' && <Overview stats={stats} onView={setView} />}
          {view === 'coach' && (stats.coach ? <CoachView coach={stats.coach} /> : <p className="loading">Loading…</p>)}

          {view === 'matches' && (
            <section>
              <p className="result-count">
                {stats.recent.length} stored {stats.recent.length === 1 ? 'match' : 'matches'}
                {stats.syncedAt > 0 && ` · synced ${ago(stats.syncedAt)}`}
              </p>
              {stats.recent.length === 0 && <p className="loading">{subject ? 'Riot returned no matches for this player here.' : 'No matches stored yet. Play a game, then refresh.'}</p>}
              {subject && stats.recent.length > 0 && <p className="footnote">Their most recent matches. Each refresh pulls up to 10 more of what Riot still serves.</p>}
            </section>
          )}

          {view === 'matches' && stats.recent.length > 0 && (() => {
            const last = stats.recent.slice(0, 20);
            const wins = last.filter(m => m.won === true).length;
            const losses = last.filter(m => m.won === false).length;
            const kills = last.reduce((a, m) => a + m.kills, 0);
            const deaths = last.reduce((a, m) => a + m.deaths, 0);
            return (
              <div className="panel stat-last">
                <span className="eyebrow">Last {last.length} matches</span>
                <b>{wins}W – {losses}L <small>({pct(wins, wins + losses)}%)</small></b>
                <span>{(deaths > 0 ? kills / deaths : kills).toFixed(2)} K/D · {Math.round(last.reduce((a, m) => a + m.adr, 0) / last.length)} ADR · {Math.round(last.reduce((a, m) => a + m.acs, 0) / last.length)} ACS</span>
              </div>
            );
          })()}

          {view === 'matches' && (
            <>
              <MatchDays matches={stats.recent.slice(0, shown)} onOpen={openMatch} />
              {shown < stats.recent.length && (
                <div className="row-buttons"><button className="btn" onClick={() => setShown(n => n + PAGE)}>Show more</button></div>
              )}
            </>
          )}

          {view === 'breakdown' && (
            <>
              <BreakdownList title="Roles" rows={stats.byRole} />
              <BreakdownList title="Agents" rows={stats.byAgent} />
              <BreakdownList title="Maps" rows={stats.byMap} />
              <WeaponList weapons={stats.weapons} />
              {stats.byAgent.length === 0 && <p className="loading">Nothing to break down yet.</p>}
            </>
          )}
          </div>
        </>
      )}

      {openId && (
        <MatchSheet
          detail={detail}
          loading={detailLoading}
          subject={subject ? riotId?.split('#')[0] : undefined}
          onClose={closeMatch}
          onPlayer={p => { closeMatch(); user.openPlayer({ puuid: p.puuid, name: p.name.split('#')[0], region: subject?.region }); }}
        />
      )}
    </main>
  );
}
