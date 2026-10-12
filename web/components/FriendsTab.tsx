'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FriendStatus } from '@/lib/social';
import PlayerSheet, { type PlayerTarget } from './PlayerSheet';
import type { UserState } from './App';
import RefreshButton from './RefreshButton';
import { peek, recall, remember } from '@/lib/fresh';

const CACHE_KEY = 'vshop:friends';
const REFRESH_MS = 30_000;
// Older than this and the list is called out as out of date while the new one loads.
const STALE_MS = 2 * 60_000;

const STATE_LABEL: Record<string, string> = {
  ingame: 'In a match',
  pregame: 'Agent select',
  queue: 'In queue',
  menus: 'Online',
  away: 'Away',
  offline: 'Offline',
};

function FriendRow({ friend, onOpen }: { friend: FriendStatus; onOpen: (friend: FriendStatus) => void }) {
  const live = friend.state === 'ingame';
  return (
    <button className={`friend friend-${friend.state}`} onClick={() => onOpen(friend)}>
      {live && friend.mapArt && <img className="friend-map" src={friend.mapArt} alt="" loading="lazy" decoding="async" />}
      <span className="friend-body">
        <span className="friend-top">
          {friend.tierIcon && <img className="friend-tier" src={friend.tierIcon} alt={friend.tierName ?? ''} title={friend.tierName ?? ''} loading="lazy" />}
          <span className="friend-name">{friend.name}</span>
          <span className="friend-tag">#{friend.tag}</span>
          {friend.partySize && friend.partySize > 1 && <span className="friend-party">party of {friend.partySize}</span>}
        </span>
        <span className="friend-label">
          {friend.label}
          {friend.map && live && ` · ${friend.map}`}
        </span>
        {friend.progress !== null && friend.score && (
          <span className="friend-progress" aria-hidden>
            <span style={{ width: `${Math.round(friend.progress * 100)}%` }} />
          </span>
        )}
      </span>
      {friend.score && (
        <span className="friend-score">
          <span className="friend-score-nums"><b>{friend.score[0]}</b>–<b>{friend.score[1]}</b></span>
          {friend.matchPoint && <em>match point</em>}
        </span>
      )}
    </button>
  );
}

export default function FriendsTab({ user, preview = false }: { user: UserState; preview?: boolean }) {
  // `preview`: being slid in beside another tab during a swipe, not opened. Every list fetch announces you to
  // your friends as Away, so a swipe that is let go of again mustn't make one.
  // Starts from the list the tab showed last time: no skeleton-then-list swap on every visit.
  const last = peek<{ friends: FriendStatus[]; fetchedAt: number }>('friends');
  const [friends, setFriends] = useState<FriendStatus[]>(() => last?.friends ?? []);
  const [error, setError] = useState<string | null>(null);
  // False until a load starts: the tab can mount in a background window, where nothing loads yet.
  const [loading, setLoading] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<number | null>(() => last?.fetchedAt ?? null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState<PlayerTarget | null>(null);
  const [canSearch, setCanSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const openFriend = useCallback((f: FriendStatus) => setOpen({ puuid: f.puuid, name: f.name }), []);
  const closeSheet = useCallback(() => setOpen(null), []);

  useEffect(() => {
    fetch('/api/player').then(r => r.json()).then((d: { lookup?: boolean }) => setCanSearch(Boolean(d.lookup))).catch(() => {});
  }, []);

  const search = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (searching || !query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/player', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ riotId: query }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Search failed');
      setOpen({ puuid: data.puuid, name: data.name, region: data.region });
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  }, [query, searching]);

  const lastAt = useRef<number | null>(null);
  useEffect(() => { lastAt.current = fetchedAt; }, [fetchedAt]);

  // The 30s poll runs silently while the list on screen is recent; a stale or empty list shows
  // that it's loading. Indicators every half minute read as the page constantly reloading.
  const load = useCallback(async (force = false, quiet = false) => {
    // Each fetch announces you online to friends, so a list seen seconds ago isn't asked for again.
    const kept = force ? null : recall<{ friends: FriendStatus[]; fetchedAt: number }>('friends', 15_000);
    if (kept) {
      setFriends(kept.friends);
      setFetchedAt(kept.fetchedAt);
      return true;
    }
    if (!quiet) setLoading(true);
    try {
      const res = await fetch('/api/friends', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not reach Riot chat');
      setFriends(data.friends);
      setFetchedAt(data.fetchedAt);
      remember('friends', data);
      setError(null);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      // Instant paint from the last snapshot; localStorage isn't readable during SSR.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached && !peek('friends')) {
        const data = JSON.parse(cached);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setFriends(data.friends ?? []);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setFetchedAt(data.fetchedAt ?? null);
      }
    } catch {}

    if (preview) return;
    // Poll only while the tab is actually being looked at.
    const tick = () => {
      if (document.visibilityState === 'visible') load(false, lastAt.current !== null && Date.now() - lastAt.current < STALE_MS);
      timer.current = setTimeout(tick, REFRESH_MS);
    };
    tick();
    // Coming back to the app shouldn't mean looking at an old list for up to half a minute.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer.current) clearTimeout(timer.current);
      tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load, preview]);

  // Checked against the clock at render: every load and poll re-renders, which is often enough.
  // eslint-disable-next-line react-hooks/purity
  const stale = fetchedAt !== null && Date.now() - fetchedAt > STALE_MS;
  const online = friends.filter(f => f.state !== 'offline');
  const offline = friends.filter(f => f.state === 'offline');
  const inMatch = friends.filter(f => f.state === 'ingame').length;

  return (
    <main className="wrap">
      <header className="topbar">
        <h1 className="display">Friends</h1>
        <RefreshButton onRefresh={() => load(true)} busy={loading} what="Friends" updatedAt={fetchedAt ?? undefined} />
      </header>
      {loading && <div className="loadbar" role="progressbar" aria-label="Loading friends" />}

      {error && <div className="notice notice-red">{error}</div>}

      {canSearch && (
        <form className="friend-search" onSubmit={search}>
          <input type="search" placeholder="Look up any player — name#tag" value={query} onChange={e => setQuery(e.target.value)} aria-label="Look up a player by Riot ID" autoCapitalize="none" autoCorrect="off" />
          <button className="btn" disabled={searching || !query.trim()}>{searching ? '…' : 'Find'}</button>
        </form>
      )}
      {searchError && <div className="notice notice-red">{searchError}</div>}

      <p className="result-count">
        {online.length} online{inMatch > 0 && ` · ${inMatch} in a match`}
        {fetchedAt && ` · updated ${new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
        {stale && <em className="stale">{loading ? ' · out of date, updating…' : ' · out of date'}</em>}
      </p>

      {friends.length === 0 && !error && (
        <div className="friend-list" aria-busy="true" aria-label="Asking Riot chat who's around">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="friend friend-skeleton" aria-hidden />)}
        </div>
      )}

      {online.length > 0 && (
        <section className={stale && loading ? 'is-stale' : undefined}>
          <div className="friend-list">
            {online.map(f => <FriendRow key={f.puuid} friend={f} onOpen={openFriend} />)}
          </div>
        </section>
      )}

      {offline.length > 0 && (
        <section>
          <div className="section-head">
            <h2 className="display">Offline</h2>
            <span className="countdown">{offline.length}</span>
          </div>
          <div className="friend-list">
            {offline.map(f => <FriendRow key={f.puuid} friend={f} onOpen={openFriend} />)}
          </div>
        </section>
      )}

      <p className="footnote">
        Status comes from Riot chat, the same source as the Riot Mobile app. While this tab is open, friends see you as Away.
      </p>

      {open && (
        <PlayerSheet
          key={open.puuid}
          target={open}
          friend={friends.find(f => f.puuid === open.puuid)}
          onClose={closeSheet}
          onStats={player => { setOpen(null); user.openPlayer(player); }}
        />
      )}
    </main>
  );
}
