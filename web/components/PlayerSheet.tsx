'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerProfile } from '@/lib/profile';
import type { FriendStatus } from '@/lib/social';
import type { MatchDetail } from '@/lib/stats';
import MatchSheet from './MatchSheet';

export interface PlayerTarget {
  puuid: string;
  /** Shown until the profile arrives. */
  name?: string;
  /** Set for players found by search, who may be on another shard. */
  region?: string | null;
  /** Open the stats with the comparison against you already showing. */
  compare?: boolean;
}

function ago(t: number) {
  const mins = Math.floor((Date.now() - t) / 60_000);
  if (!t || mins < 0) return '';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/**
 * A player's rank, what they're doing now and their recent ranked games. Opened from a
 * friend, a scoreboard row or a search; players inside it open in place.
 */
export default function PlayerSheet({ target, friend, onClose, onStats }: { target: PlayerTarget; friend?: FriendStatus; onClose: () => void; onStats?: (player: PlayerTarget) => void }) {
  const [who, setWho] = useState(target);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const details = useRef(new Map<string, MatchDetail>());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  useEffect(() => {
    // A slow answer for the previous player must not land on this one.
    let stale = false;
    const query = who.region ? `?region=${encodeURIComponent(who.region)}` : '';
    fetch(`/api/player/${who.puuid}${query}`, { cache: 'no-store' })
      .then(async res => {
        const data = await res.json();
        if (stale) return;
        if (res.ok) setProfile(data as PlayerProfile);
        else setError(data.relinkNeeded ? 'Riot sign-in expired — run npm run link on your PC.' : data.error ?? 'Could not load this player.');
      })
      .catch(() => !stale && setError('Offline — could not load this player.'));
    return () => { stale = true; };
  }, [who]);

  const openPlayer = useCallback((next: PlayerTarget) => {
    setMatchId(null);
    setDetail(null);
    setProfile(null);
    setError(null);
    details.current.clear();
    setWho(next);
  }, []);

  const openMatch = useCallback(async (id: string) => {
    const key = `${id}:${who.puuid}`;
    setMatchId(id);
    const cached = details.current.get(key);
    setDetail(cached ?? null);
    if (cached) return;
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/stats/match/${id}?as=${who.puuid}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as MatchDetail;
        details.current.set(key, data);
        setDetail(data);
      }
    } catch {}
    setDetailLoading(false);
  }, [who.puuid]);

  const status = friend && friend.puuid === who.puuid ? friend : null;
  const title = profile?.name ?? who.name ?? 'Player';
  const rank = profile?.rank;
  const last = profile?.recent[0];

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose}>
        {/* The sheet's background is built from --tier; without it the sheet is see-through. */}
        <div className="sheet match-sheet player-sheet" style={{ '--tier': '#5a6570' } as React.CSSProperties} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
          <div className="sheet-grip" aria-hidden />
          <button className="sheet-close" onClick={onClose} aria-label="Close">✕</button>

          <div className="sheet-head">
            <div>
              <h2 className="display">{title}</h2>
              <span className="eyebrow">
                {profile?.tag ? `#${profile.tag}` : ''}
                {status && `${profile?.tag ? ' · ' : ''}${status.label}${status.map && status.state === 'ingame' ? ` · ${status.map}` : ''}`}
              </span>
            </div>
          </div>

          {onStats && (
            <div className="row-buttons player-actions">
              <button className="btn" onClick={() => onStats({ ...who, name: title })}>Full stats</button>
              <button className="btn" onClick={() => onStats({ ...who, name: title, compare: true })}>Compare with me</button>
            </div>
          )}

          {error && <div className="notice notice-red">{error}</div>}
          {!profile && !error && <p className="loading">Loading player…</p>}

          {profile && (
            <>
              {rank ? (
                <div className="stat-rank panel">
                  <div className="stat-rank-badge">
                    {rank.icon ? <img src={rank.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-rank-empty" aria-hidden />}
                  </div>
                  <div className="stat-rank-text">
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
                      {rank.games > 0 ? `${rank.wins} W · ${Math.max(rank.games - rank.wins, 0)} L this act` : 'No ranked games this act'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="notice">Riot didn&apos;t return a rank for this player.</div>
              )}

              {profile.live && (
                <section>
                  <div className="section-head">
                    <h2 className="display">Live · {profile.live.map}</h2>
                    {status?.score && <span className="countdown"><strong>{status.score[0]}–{status.score[1]}</strong></span>}
                  </div>
                  {profile.live.teams.map(team => (
                    <div key={team.id} className="match-board">
                      <div className="match-board-head">
                        <span className="eyebrow">{team.theirs ? `${title}'s team` : 'Enemy team'}</span>
                      </div>
                      <ul className="live-roster">
                        {team.players.map(p => (
                          <li key={p.puuid} className={p.puuid === who.puuid ? 'you' : ''}>
                            {p.agentIcon && <img src={p.agentIcon} alt="" loading="lazy" decoding="async" />}
                            {p.name && p.puuid !== who.puuid
                              ? <button className="match-player" onClick={() => openPlayer({ puuid: p.puuid, name: p.name!.split('#')[0], region: who.region })}>{p.name}</button>
                              : <span>{p.name ?? 'Hidden player'}</span>}
                            <em>{p.agent}{p.level !== null && ` · Lv ${p.level}`}</em>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              )}

              <section>
                <div className="section-head"><h2 className="display">Recent Ranked</h2></div>
                {profile.recent.length === 0 && <p className="loading">No ranked games Riot still reports.</p>}
                <div className="match-list">
                  {profile.recent.map(m => (
                    <button key={m.id} className={`match-row player-match ${m.delta > 0 ? 'win' : m.delta < 0 ? 'loss' : 'draw'}`} onClick={() => openMatch(m.id)}>
                      <span className="match-art">{m.mapArt && <img src={m.mapArt} alt="" loading="lazy" decoding="async" />}</span>
                      <span className="match-text">
                        <span className="match-map">{m.map}</span>
                        <span className="match-meta">{ago(m.at)}</span>
                      </span>
                      <span className="match-score"><em className={m.delta >= 0 ? 'up' : 'down'}>{signed(m.delta)} RR</em></span>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {matchId && (
        <MatchSheet
          detail={detail}
          loading={detailLoading}
          subject={title}
          onClose={() => { setMatchId(null); setDetail(null); }}
          onPlayer={p => openPlayer({ puuid: p.puuid, name: p.name.split('#')[0], region: who.region })}
        />
      )}
    </>
  );
}
