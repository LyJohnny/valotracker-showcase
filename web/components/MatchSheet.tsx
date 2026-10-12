'use client';

import { useEffect, useState } from 'react';
import type { MatchDetail, ScoreRow } from '@/lib/stats';

type Tab = 'board' | 'rounds' | 'duels';
const ENDINGS: Record<string, string> = { Elimination: 'Elimination', Defuse: 'Spike defused', Detonate: 'Spike detonated', Time: 'Time ran out', Surrendered: 'Surrender' };
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

const localDateTime = (t: number) =>
  t > 0 ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const outcome = (won: boolean | null) => (won === true ? 'win' : won === false ? 'loss' : 'draw');

/** Both scoreboards and the round-by-round score for one match. */
export default function MatchSheet({ detail, loading, onClose, onPlayer, subject }: {
  detail: MatchDetail | null;
  loading: boolean;
  onClose: () => void;
  /** Makes named players tappable. */
  onPlayer?: (player: ScoreRow) => void;
  /** Whose side the match is shown from, when it isn't yours. */
  subject?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  // When the viewer isn't in the match, "ally" is only a fallback to the first team — don't claim it as theirs.
  const found = detail?.teams.some(t => t.players.some(p => p.you)) ?? false;
  const teamLabel = (ally: boolean, n: number) => (!found ? `Team ${n + 1}` : !ally ? 'Enemy team' : subject ? `${subject}'s team` : 'Your team');
  const [tab, setTab] = useState<Tab>('board');
  const tabs: { key: Tab; label: string }[] = [
    { key: 'board', label: 'Scoreboard' },
    { key: 'rounds', label: 'Rounds' },
    // Duels need the viewer in the match.
    ...(detail && detail.duels.length > 0 ? [{ key: 'duels' as const, label: 'Duels' }] : []),
  ];
  const tint = detail?.won === true ? '#8fd694' : detail?.won === false ? 'var(--red)' : '#5a6570';

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet match-sheet"
        style={{ '--tier': tint } as React.CSSProperties}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={detail ? `${detail.map} match` : 'Match'}
      >
        <div className="sheet-grip" aria-hidden />
        <button className="sheet-close" onClick={onClose} aria-label="Close">✕</button>

        {!detail && <p className="loading">{loading ? 'Loading match…' : 'Could not load this match.'}</p>}

        {detail && (
          <>
            <div className="sheet-head">
              <div>
                <h2 className="display">{detail.map}</h2>
                <span className="eyebrow">{detail.mode} · {localDateTime(detail.at)}</span>
              </div>
              <span className={`match-final ${outcome(detail.won)}`}>{detail.scoreAlly}<i>-</i>{detail.scoreEnemy}</span>
            </div>

            {detail.rounds.length > 0 && (
              <div className="match-rounds" aria-label="Round by round">
                {detail.rounds.map(r => (
                  <span key={r.n} className={r.wonByAlly === true ? 'up' : r.wonByAlly === false ? 'down' : ''} title={`Round ${r.n}: ${r.ally}-${r.enemy}`} />
                ))}
              </div>
            )}

            <div className="chips" role="tablist">
              {tabs.map(t => (
                <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'chip active' : 'chip'} onClick={() => setTab(t.key)}>{t.label}</button>
              ))}
            </div>

            {tab === 'board' && detail.teams.map((team, n) => (
              <div key={team.id} className="match-board">
                <div className="match-board-head">
                  <span className="eyebrow">{teamLabel(team.ally, n)}</span>
                  <span className={`match-board-score ${outcome(team.won)}`}>{team.rounds}</span>
                </div>
                {/* Wide like a tracker's scoreboard: the name column stays put while the numbers scroll. */}
                <div className="match-scroll">
                  <table className="match-table">
                    <thead>
                      <tr>
                        <th scope="col">Player</th>
                        {['ACS', 'K', 'D', 'A', '+/-', 'K/D', 'DDΔ', 'ADR', 'HS%', 'KAST', 'FK', 'FD', 'MK'].map(h => <th key={h} scope="col">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {team.players.map(p => (
                        <tr key={p.puuid || p.name} className={p.you ? 'you' : ''}>
                          <th scope="row">
                            {p.agentIcon && <img src={p.agentIcon} alt={p.agent} loading="lazy" decoding="async" />}
                            {p.tierIcon && <img className="match-tier" src={p.tierIcon} alt={p.tierName} title={p.tierName} loading="lazy" decoding="async" />}
                            {onPlayer && p.puuid && !p.you && p.named
                              ? <button className="match-player" title={p.name} onClick={() => onPlayer(p)}>{p.name.split('#')[0]}</button>
                              : <span className={p.named ? '' : 'match-anon'} title={p.name}>{p.name.split('#')[0]}</span>}
                          </th>
                          <td><b>{p.acs}</b></td>
                          <td>{p.kills}</td>
                          <td>{p.deaths}</td>
                          <td>{p.assists}</td>
                          <td className={p.kills >= p.deaths ? 'up' : 'down'}>{signed(p.kills - p.deaths)}</td>
                          <td>{(p.deaths > 0 ? p.kills / p.deaths : p.kills).toFixed(2)}</td>
                          <td className={p.ddDelta >= 0 ? 'up' : 'down'}>{signed(p.ddDelta)}</td>
                          <td>{p.adr}</td>
                          <td>{p.hs}%</td>
                          <td>{p.kast === null ? '—' : `${p.kast}%`}</td>
                          <td>{p.fb}</td>
                          <td>{p.fd}</td>
                          <td>{p.mk}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            {tab === 'rounds' && (
              <ol className="round-list">
                {detail.rounds.map(r => (
                  <li key={r.n} className={r.wonByAlly === true ? 'up' : r.wonByAlly === false ? 'down' : ''}>
                    <b>{r.n}</b>
                    <span>{ENDINGS[r.code] ?? 'Round over'}{r.ceremony && <i>{r.ceremony === 'TeamAce' ? 'Team ace' : r.ceremony}</i>}</span>
                    <em>{r.kills > 0 && `${r.kills}K`}{r.died && ' ✕'}</em>
                    <strong>{r.ally}<i>-</i>{r.enemy}</strong>
                  </li>
                ))}
              </ol>
            )}

            {tab === 'duels' && (
              <ul className="duel-list">
                {detail.duels.map(d => (
                  <li key={d.puuid}>
                    {d.agentIcon && <img src={d.agentIcon} alt="" loading="lazy" decoding="async" />}
                    <span>{d.name}</span>
                    <b className={d.kills >= d.deaths ? 'up' : 'down'}>{d.kills}<i>–</i>{d.deaths}</b>
                    <em aria-hidden><i style={{ width: `${d.kills + d.deaths > 0 ? (d.kills / (d.kills + d.deaths)) * 100 : 50}%` }} /></em>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
