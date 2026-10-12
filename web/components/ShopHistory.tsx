'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { HistorySkin, ShopHistoryView, SkinView } from '@/lib/view-types';
import AccessorySheet from './AccessorySheet';
import type { UserState } from './App';
import { peek, recall, remember } from '@/lib/fresh';

const PAGE = 30;

type Sort = 'most' | 'latest' | 'name';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'most', label: 'Most seen' },
  { key: 'latest', label: 'Latest' },
  { key: 'name', label: 'A–Z' },
];

// Dates are the UTC day each shop started; noon keeps them on that day in any time zone.
const when = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric' });
const span = (first: string, last: string) => (first === last ? when(first) : `${when(first)} – ${when(last)}`);
const ago = (days: number) => (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
const vp = (n: number | null) => (n === null ? '—' : `${n.toLocaleString()} VP`);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function Art({ skin }: { skin: HistorySkin }) {
  return skin.image ? <img src={skin.image} alt="" loading="lazy" decoding="async" /> : <span />;
}

export default function ShopHistory({ user, onBack }: { user: UserState; onBack: () => void }) {
  // Starts from what it showed last time; the history only changes once a day.
  const [data, setData] = useState<ShopHistoryView | null>(() => peek<ShopHistoryView>('shop-history'));
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('most');
  const [shown, setShown] = useState(PAGE);
  // When the view opened, for "ends" vs "ended": a Night Market doesn't end while you look.
  const [openedAt] = useState(() => Date.now());
  const [accessory, setAccessory] = useState<ShopHistoryView['accessories'][number]['offers'][number] | null>(null);
  const closeAccessory = useCallback(() => setAccessory(null), []);

  const openSkin = useCallback(async (skin: HistorySkin) => {
    if (skin.pending) return;
    try {
      const res = await fetch(`/api/skin/${skin.id}`);
      if (res.ok) user.open((await res.json()) as SkinView);
    } catch {}
  }, [user]);

  useEffect(() => {
    if (recall('shop-history', 10 * 60_000)) return;
    fetch('/api/shop/history', { cache: 'no-store' })
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? 'Shop history unavailable');
        return d as ShopHistoryView;
      })
      .then(d => {
        setData(d);
        remember('shop-history', d);
        setError(null);
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const skins = useMemo(() => {
    const list = [...(data?.skins ?? [])];
    if (sort === 'latest') list.sort((a, b) => b.last.localeCompare(a.last) || b.count - a.count);
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [data, sort]);

  const back = (
    <div className="row-buttons">
      <button className="btn" onClick={onBack}>Back to the shop</button>
    </div>
  );

  if (!data) {
    return (
      <>
        {error ? <div className="notice notice-red">{error}</div> : <p className="loading">Loading shop history…</p>}
        {back}
      </>
    );
  }

  const appearances = data.tiers.reduce((a, t) => a + t.count, 0);
  const repeats = data.skins.filter(s => s.count > 1).length;

  return (
    <>
      {error && <div className="notice notice-red">{error}</div>}

      <p className="hist-intro">
        {data.days === 0
          ? 'No days recorded yet. The shop is saved once a day, so this fills in from tomorrow.'
          : <>
              <strong>{plural(data.days, 'day')}</strong> recorded{data.from && data.to && <>, {span(data.from, data.to)}</>}.
              Every day&apos;s four offers are a fresh random draw for your account alone: Riot doesn&apos;t publish
              the odds, and a skin that hasn&apos;t come up isn&apos;t due — yesterday doesn&apos;t change tomorrow.
              With this few days, repeats and gaps are mostly chance.
            </>}
      </p>

      <div className="hist-stats">
        <div><strong>{data.days}</strong><span>Days recorded</span></div>
        <div><strong>{data.skins.length}</strong><span>Different skins</span></div>
        <div><strong>{repeats}</strong><span>Seen more than once</span></div>
        <div><strong>{data.nightMarkets.length}</strong><span>Night Markets</span></div>
      </div>

      {data.wishlist.length > 0 && (
        <section className="hist-section">
          <div className="section-head"><h2 className="display">Wishlist</h2></div>
          <div className="hist-rows">
            {data.wishlist.map(w => (
              <button key={w.id} className="hist-row" style={{ '--tier': w.tier?.color ?? '#5a6570' } as React.CSSProperties} onClick={() => openSkin(w)}>
                <Art skin={w} />
                <span className="hist-body">
                  <span className="hist-name">{w.name}</span>
                  <span className="hist-meta">
                    {w.last !== null && w.daysAgo !== null
                      ? <>Last seen <em>{ago(w.daysAgo)}</em> · {w.count}× in {plural(data.days, 'day')}</>
                      : <>Not in your daily offers yet in {plural(data.days, 'day')} recorded</>}
                    {w.nightMarket && <> · in a Night Market {when(w.nightMarket)}</>}
                    {w.owned && <i> · owned</i>}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {data.tiers.length > 0 && (
        <section className="hist-section">
          <div className="section-head">
            <h2 className="display">Price tiers</h2>
            <span className="countdown">{plural(appearances, 'daily offer')}</span>
          </div>
          <div className="hist-tiers">
            {data.tiers.map(t => (
              <div key={t.tier?.name ?? 'none'} className="hist-tier" style={{ '--tier': t.tier?.color ?? '#5a6570' } as React.CSSProperties}>
                {t.tier ? <img src={t.tier.icon} alt="" /> : <span />}
                <span className="hist-tier-name">{t.tier?.name ?? 'Unknown'}<small>{t.prices.map(p => p.toLocaleString()).join(' / ')} VP</small></span>
                <span className="hist-bar"><span style={{ width: `${(t.count / appearances) * 100}%` }} /></span>
                <span className="hist-tier-count">{t.count}<small>{Math.round((t.count / appearances) * 100)}%</small></span>
              </div>
            ))}
          </div>
        </section>
      )}

      {data.skins.length > 0 && (
        <section className="hist-section">
          <div className="section-head"><h2 className="display">Daily offers</h2></div>
          <div className="chips">
            {SORTS.map(s => (
              <button key={s.key} className={sort === s.key ? 'chip active' : 'chip'} onClick={() => { setSort(s.key); setShown(PAGE); }}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="result-count">{plural(data.skins.length, 'skin')} in {plural(data.days, 'day')}</p>
          <div className="hist-rows">
            {skins.slice(0, shown).map(s => (
              <button key={s.id} className={s.pending ? 'hist-row pending' : 'hist-row'} style={{ '--tier': s.tier?.color ?? '#5a6570' } as React.CSSProperties} onClick={() => openSkin(s)} aria-disabled={s.pending}>
                <Art skin={s} />
                <span className="hist-body">
                  <span className="hist-name">
                    {s.name}
                    {user.wishlist.has(s.id) && <em> ★</em>}
                  </span>
                  <span className="hist-meta">
                    <b>{s.count}×</b> · {s.count > 1 ? `first ${when(s.first)} · last ${when(s.last)}` : when(s.last)}
                    {s.owned && <i> · owned</i>}
                  </span>
                </span>
                <span className="hist-price">{vp(s.price)}</span>
              </button>
            ))}
          </div>
          {shown < skins.length && (
            <div className="row-buttons">
              <button className="btn" onClick={() => setShown(n => n + PAGE)}>Show more</button>
            </div>
          )}
        </section>
      )}

      {data.nightMarkets.length > 0 && (
        <section className="hist-section">
          <div className="section-head"><h2 className="display">Night Markets</h2></div>
          <div className="hist-runs">
            {data.nightMarkets.map(m => (
              <article key={m.endsAt} className="arc">
                <p className="hist-run-head">Seen {span(m.first, m.last)} · {m.endsAt > openedAt ? 'ends' : 'ended'} {new Date(m.endsAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</p>
                <div className="arc-skins">
                  {m.offers.map(o => (
                    <button key={o.id} className="arc-skin" style={{ '--tier': o.tier?.color ?? '#5a6570' } as React.CSSProperties} onClick={() => openSkin(o)}>
                      <Art skin={o} />
                      <span>{o.name}</span>
                      <small className="hist-offer-price">{vp(o.price)}{o.discountPercent !== null && ` · -${o.discountPercent}%`}</small>
                      {o.owned && <b>✓</b>}
                      {user.wishlist.has(o.id) && <em>★</em>}
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {data.bundles.length > 0 && (
        <section className="hist-section">
          <div className="section-head"><h2 className="display">Featured bundles</h2></div>
          <div className="archive">
            {data.bundles.map(b => (
              <article key={`${b.name}-${b.endsAt}`} className="arc">
                <div className="arc-head">
                  {b.art ? <img className="arc-art" src={b.art} alt="" loading="lazy" decoding="async" /> : <span className="arc-art hist-art-none" />}
                  <span className="arc-body">
                    <span className="arc-name">{b.name}</span>
                    <span className="arc-meta">Seen {span(b.first, b.last)}</span>
                  </span>
                  <span className="arc-price">{vp(b.price)}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {data.accessories?.length > 0 && (
        <section className="hist-section">
          <div className="section-head"><h2 className="display">Accessories</h2></div>
          <div className="hist-runs">
            {data.accessories.map(a => (
              <article key={a.endsAt} className="arc">
                <p className="hist-run-head">Seen {span(a.first, a.last)} · {a.endsAt > openedAt ? 'ends' : 'ended'} {new Date(a.endsAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</p>
                <div className="arc-skins">
                  {a.offers.map(o => (
                    <button key={o.id} className="arc-skin" onClick={() => setAccessory({ ...o, views: o.views ?? [] })}>
                      {o.image ? <img src={o.image} alt="" loading="lazy" decoding="async" /> : <span />}
                      <span>{o.name}</span>
                      <small className="hist-offer-price">{o.kind} · {o.price === null ? '—' : `${o.price.toLocaleString()} KC`}</small>
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {accessory && <AccessorySheet item={accessory} icon={null} onClose={closeAccessory} />}

      <p className="footnote">Saved once a day with the shop · counts are days a skin was in your daily offers</p>
      {back}
    </>
  );
}
