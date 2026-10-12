'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BundleRecord } from '@/lib/bundles';
import type { SkinView } from '@/lib/view-types';
import type { UserState } from './App';

const CACHE_KEY = 'vshop:bundles';
const PAGE = 30;

type Sort = 'newest' | 'oldest' | 'expensive' | 'cheapest' | 'name';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'newest', label: 'Newest' },
  { key: 'oldest', label: 'Oldest' },
  { key: 'expensive', label: 'Priciest' },
  { key: 'cheapest', label: 'Cheapest' },
  { key: 'name', label: 'A–Z' },
];

const when = (iso: string | null) =>
  iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'Date unknown';

export default function BundleArchive({ user, onBack }: { user: UserState; onBack: () => void }) {
  const [records, setRecords] = useState<BundleRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [shown, setShown] = useState(PAGE);
  const [openUrl, setOpenUrl] = useState<string | null>(null);

  const openSkin = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/skin/${id}`);
      if (res.ok) user.open((await res.json()) as SkinView);
    } catch {}
  }, [user]);

  useEffect(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      // Instant paint from the last copy; localStorage isn't readable during SSR.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached) setRecords(JSON.parse(cached));
    } catch {}
    fetch('/api/bundles')
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error ?? 'Archive unavailable');
        return data as { records: BundleRecord[] };
      })
      .then(d => {
        setRecords(d.records);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(d.records)); } catch {}
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = records.filter(b => !q || b.name.toLowerCase().includes(q));
    const date = (b: BundleRecord) => b.firstReleased ?? '';
    return [...list].sort((a, b) => {
      if (sort === 'newest') return date(b).localeCompare(date(a));
      if (sort === 'oldest') return date(a).localeCompare(date(b));
      if (sort === 'expensive') return (b.price ?? 0) - (a.price ?? 0);
      if (sort === 'cheapest') return (a.price ?? Infinity) - (b.price ?? Infinity);
      return a.name.localeCompare(b.name);
    });
  }, [records, query, sort]);

  return (
    <>
      <div className="filters">
        <input
          id="bundle-search"
          type="search"
          placeholder="Search bundles…"
          value={query}
          onChange={e => { setQuery(e.target.value); setShown(PAGE); }}
          aria-label="Search bundles"
        />
        <div className="chips">
          {SORTS.map(s => (
            <button key={s.key} className={sort === s.key ? 'chip active' : 'chip'} onClick={() => { setSort(s.key); setShown(PAGE); }}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="notice notice-red">{error}</div>}
      {records.length === 0 && !error && <p className="loading">Loading the bundle archive…</p>}
      {records.length > 0 && <p className="result-count">{results.length} bundles · every one Riot has sold</p>}

      <div className="archive">
        {results.slice(0, shown).map(b => {
          // Copies cached before skins were served have no list at all.
          const skins = b.skins ?? [];
          const open = openUrl === b.wikiUrl && skins.length > 0;
          const owned = skins.filter(s => user.owned.has(s.id)).length;
          return (
            <article key={b.wikiUrl} className={open ? 'arc arc-open' : 'arc'}>
              <button className="arc-head" onClick={() => setOpenUrl(open ? null : b.wikiUrl)} disabled={skins.length === 0} aria-expanded={open}>
                {b.art && <img className="arc-art" src={b.art} alt="" loading="lazy" decoding="async" />}
                <span className="arc-body">
                  <span className="arc-name">{b.name}</span>
                  <span className="arc-meta">
                    {when(b.firstReleased)}
                    {b.patches.length > 1 && <em> · returned {b.patches.length - 1}×</em>}
                    {skins.length > 0 && ` · ${skins.length} skins`}
                    {owned > 0 && <i> · {owned} owned</i>}
                  </span>
                </span>
                <span className="arc-price">{b.price ? `${b.price.toLocaleString()} VP` : '—'}</span>
              </button>
              {open && (
                <div className="arc-skins">
                  {skins.map(s => (
                    <button key={s.id} className="arc-skin" style={{ '--tier': s.tierColor ?? '#5a6570' } as React.CSSProperties} onClick={() => openSkin(s.id)}>
                      {s.image && <img src={s.image} alt="" loading="lazy" decoding="async" />}
                      <span>{s.name}</span>
                      {user.owned.has(s.id) && <b>✓</b>}
                      {user.wishlist.has(s.id) && <em>★</em>}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {shown < results.length && (
        <div className="row-buttons">
          <button className="btn" onClick={() => setShown(s => s + PAGE)}>Show more</button>
        </div>
      )}

      <p className="footnote">
        Release dates and prices from the VALORANT Fandom wiki (CC BY-SA) · art from valorant-api.com
      </p>
      <div className="row-buttons">
        <button className="btn" onClick={onBack}>Back to the shop</button>
      </div>
    </>
  );
}
