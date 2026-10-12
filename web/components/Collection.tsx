'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CollectionData, CollectionItem, SkinView, WeaponInfo } from '@/lib/view-types';
import type { UserState } from './App';
import { enablePush, pushState } from '@/lib/push-client';
import { BellIcon } from './icons';

const CACHE_KEY = 'vshop:collection:v2';
const PAGE = 40;

type Filter = 'all' | 'wishlist' | 'owned' | 'missing';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'wishlist', label: '★ Starred' },
  { key: 'owned', label: 'Owned' },
  { key: 'missing', label: 'Not owned' },
];

export default function Collection({ user, weaponId, onWeapon }: {
  user: UserState;
  weaponId: string | null;
  onWeapon: (id: string | null) => void;
}) {
  const [data, setData] = useState<CollectionData>({ items: [], weapons: [] });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(PAGE);
  const [alerts, setAlerts] = useState('');
  const [alertState, setAlertState] = useState<'on' | 'off' | 'blocked' | 'unsupported'>('off');
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      // One-time restore of the cached skin list; localStorage isn't readable during SSR.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached) setData(JSON.parse(cached));
    } catch {}
    fetch('/api/collection')
      .then(r => r.json())
      .then((d: CollectionData) => {
        setData(d);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch {}
      })
      .catch(() => {});
    pushState().then(setAlertState);
  }, []);

  const { items, weapons } = data;

  // Skins per weapon, so each weapon card can show an owned count like the game does.
  const byWeapon = useMemo(() => {
    const map = new Map<string, CollectionItem[]>();
    for (const item of items) {
      const list = map.get(item.weaponId);
      if (list) list.push(item);
      else map.set(item.weaponId, [item]);
    }
    return map;
  }, [items]);

  const weapon = weaponId ? weapons.find(w => w.id === weaponId) ?? null : null;

  // Inside a weapon, search and filters stay inside that weapon. From the weapon
  // list they search everything.
  const scope = useMemo(
    () => (weaponId ? byWeapon.get(weaponId) ?? [] : items),
    [weaponId, byWeapon, items],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scope.filter(i => {
      if (q && !i.name.toLowerCase().includes(q) && !i.weapon.toLowerCase().includes(q)) return false;
      if (filter === 'wishlist' && !user.wishlist.has(i.id)) return false;
      if (filter === 'owned' && !user.owned.has(i.id)) return false;
      if (filter === 'missing' && user.owned.has(i.id)) return false;
      return true;
    });
  }, [scope, query, filter, user.wishlist, user.owned]);

  // Owned first, then the rest — each already sorted rarest-first by the server.
  const sections = useMemo(() => {
    const owned = filtered.filter(i => user.owned.has(i.id));
    const locked = filtered.filter(i => !user.owned.has(i.id));
    return [
      { key: 'owned', label: 'Owned', items: owned },
      { key: 'locked', label: 'Not owned', items: locked },
    ].filter(s => s.items.length > 0);
  }, [filtered, user.owned]);

  const showList = Boolean(weapon) || query.trim().length > 0 || filter !== 'all';

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setShown(PAGE);
  };

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) setShown(s => Math.min(s + PAGE, filtered.length));
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [filtered.length]);

  const openSkin = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/skin/${id}`);
      if (res.ok) user.open((await res.json()) as SkinView);
    } catch {}
  }, [user]);

  const categories = useMemo(() => {
    const groups = new Map<string, WeaponInfo[]>();
    for (const w of weapons) {
      const list = groups.get(w.categoryLabel);
      if (list) list.push(w);
      else groups.set(w.categoryLabel, [w]);
    }
    return [...groups];
  }, [weapons]);

  const ownedHere = filtered.filter(i => user.owned.has(i.id)).length;
  let budget = shown;

  return (
    <main className="wrap">
      <header className="topbar">
        {weapon && <button className="back" onClick={() => { onWeapon(null); setShown(PAGE); }} aria-label="Back to weapons">‹</button>}
        <h1 className="display">{weapon ? weapon.name : 'Collection'}</h1>
        {user.pushAvailable && (
          <button
            className={`alerts ${alertState === 'on' ? 'on' : ''}`}
            aria-label="Wishlist alerts"
            aria-pressed={alertState === 'on'}
            onClick={async () => {
              setAlerts('Setting up…');
              setAlerts(await enablePush());
              setAlertState(await pushState());
            }}
          >
            <BellIcon muted={alertState !== 'on'} />
            <span>{alertState === 'on' ? 'Alerts On' : 'Alerts'}</span>
          </button>
        )}
      </header>

      {alerts && <div className="notice">{alerts}</div>}

      <div className="filters">
        <input
          id="collection-search"
          type="search"
          placeholder={weapon ? `Search ${weapon.name} skins…` : 'Search every skin…'}
          value={query}
          onChange={e => change(setQuery)(e.target.value)}
          aria-label="Search skins"
        />
        <div className="chips">
          {FILTERS.map(f => (
            <button key={f.key} className={filter === f.key ? 'chip active' : 'chip'} onClick={() => change(setFilter)(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 && <p className="loading">Loading skins…</p>}

      {/* Weapon picker — the in-game collection screen */}
      {!showList && items.length > 0 && (
        <>
          <p className="result-count">{items.length.toLocaleString()} skins · you own {user.owned.size.toLocaleString()}</p>
          {categories.map(([label, list]) => (
            <section key={label}>
              <div className="section-head"><h2 className="display">{label}</h2></div>
              <div className="weapons">
                {list.map(w => {
                  const all = byWeapon.get(w.id) ?? [];
                  const ownedCount = all.filter(i => user.owned.has(i.id)).length;
                  const starredCount = all.filter(i => user.wishlist.has(i.id)).length;
                  return (
                    <button key={w.id} className="weapon" onClick={() => { onWeapon(w.id); setShown(PAGE); }}>
                      {w.image && <img src={w.image} alt="" loading="lazy" decoding="async" />}
                      <span className="weapon-name">{w.name}</span>
                      <span className="weapon-count">
                        <b>{ownedCount}</b> / {all.length} owned
                        {starredCount > 0 && <em className="starred"> · ★ {starredCount}</em>}
                      </span>
                      <span className="weapon-bar" aria-hidden>
                        <span style={{ width: `${all.length ? (ownedCount / all.length) * 100 : 0}%` }} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      {/* Skin list: owned first, each group rarest first */}
      {showList && (
        <>
          <p className="result-count">
            {filtered.length.toLocaleString()} skins · {ownedHere.toLocaleString()} owned
            {!weapon && ' · across all weapons'}
          </p>
          {filtered.length === 0 && items.length > 0 && <p className="loading">Nothing matches.</p>}

          {sections.map(section => {
            const slice = section.items.slice(0, Math.max(budget, 0));
            budget -= section.items.length;
            if (slice.length === 0) return null;
            return (
              <section key={section.key}>
                <div className="section-head">
                  <h2 className="display">{section.label}</h2>
                  <span className="countdown">{section.items.length.toLocaleString()}</span>
                </div>
                <div className="skins">
                  {slice.map(item => {
                    const starred = user.wishlist.has(item.id);
                    const owned = user.owned.has(item.id);
                    return (
                      <article
                        key={item.id}
                        className={owned ? 'skin-row owned-row' : 'skin-row'}
                        style={{ '--tier': item.tier?.color ?? '#5a6570' } as React.CSSProperties}
                      >
                        <button className="skin-open" onClick={() => openSkin(item.id)}>
                          {item.image && <img src={item.image} alt="" loading="lazy" decoding="async" />}
                          <span className="skin-text">
                            <span className="skin-name">{item.name}</span>
                            <span className="skin-meta">
                              {!weapon && `${item.weapon} · `}
                              {item.tier?.name ?? 'Standard'}
                              {item.variants > 1 && ` · ${item.variants} variants`}
                              {item.hasVideo && ' · video'}
                            </span>
                          </span>
                          {item.tier && <img className="skin-tier" src={item.tier.icon} alt="" />}
                          <span className={owned ? 'own-mark yes' : 'own-mark'}>{owned ? '✓ Owned' : 'Locked'}</span>
                        </button>
                        <button
                          className={starred ? 'star on' : 'star'}
                          onClick={() => user.toggleStar(item.id)}
                          aria-pressed={starred}
                          aria-label={starred ? `Unstar ${item.name}` : `Star ${item.name}`}
                        >
                          {starred ? '★' : '☆'}
                        </button>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
          <div ref={sentinel} />
          {shown < filtered.length && <p className="loading">Loading more…</p>}
        </>
      )}
    </main>
  );
}
