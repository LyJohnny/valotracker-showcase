'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccessoryView, BundleView, OfferView, ShopView, SkinView } from '@/lib/view-types';
import type { UserState } from './App';
import BundleArchive from './BundleArchive';
import ShopHistory from './ShopHistory';
import AccessorySheet from './AccessorySheet';
import RefreshButton from './RefreshButton';
import { peek, recall, remember } from '@/lib/fresh';

const CACHE_KEY = 'vshop:last';

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const pad = (n: number) => String(n).padStart(2, '0');
function formatLeft(ms: number) {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h ${m}m` : `${pad(h)}:${pad(m)}:${pad(s % 60)}`;
}
// Device-local time with zone abbreviation, e.g. "8:00 PM EDT".
const localTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const localDateTime = (t: number) =>
  new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

function Price({ amount, base, icon, currency = 'VP' }: { amount: number; base?: number; icon: string | null; currency?: string }) {
  return (
    <span className="price">
      {base !== undefined && base > amount && <s>{base.toLocaleString()}</s>}
      {icon && <img src={icon} alt={currency} />}
      {amount.toLocaleString()}
    </span>
  );
}

function OfferCard({ offer, icon, user }: { offer: OfferView; icon: string | null; user: UserState }) {
  const { skin } = offer;
  return (
    <button className={skin.pending ? 'card pending' : 'card'} style={{ '--tier': skin.tier?.color ?? '#5a6570' } as React.CSSProperties} onClick={() => !skin.pending && user.open(skin)} aria-disabled={skin.pending}>
      {skin.tier && <img className="tier" src={skin.tier.icon} alt={skin.tier.name} />}
      <span className="card-flags">
        {user.wishlist.has(skin.id) && <span className="flag star-flag" title="On your wishlist">★</span>}
        {user.owned.has(skin.id) && <span className="flag owned-flag">OWNED</span>}
        {offer.discountPercent !== undefined && <span className="flag discount">-{offer.discountPercent}%</span>}
        {skin.pending && <span className="flag new-flag">New</span>}
      </span>
      {skin.image && <img className="skin" src={skin.image} alt="" loading="lazy" />}
      <span className="meta">
        <span className="name">{skin.name}</span>
        <Price amount={offer.price} base={offer.basePrice} icon={icon} />
      </span>
    </button>
  );
}

function AccessoryCard({ item, icon, onOpen }: { item: AccessoryView; icon: string | null; onOpen: () => void }) {
  return (
    <button className={item.pending ? 'acc-item pending' : 'acc-item'} onClick={onOpen} aria-label={`${item.name}, ${item.kind} — show larger`}>
      <span className="thumb">
        {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="thumb-kind" aria-hidden>{item.name.charAt(0)}</span>}
        {item.pending && <i className="new-flag">New</i>}
      </span>
      <span className="acc-kind">{item.kind}{item.quantity && ` ×${item.quantity}`}</span>
      <span className="bundle-item-name">{item.name}</span>
      <Price amount={item.price} icon={icon} currency="KC" />
    </button>
  );
}

function Bundle({ bundle, icon, now, onOpen }: { bundle: BundleView; icon: string | null; now: number; onOpen: (s: SkinView) => void }) {
  return (
    <section className="bundle">
      {/* Brand-new bundles have no art in the catalogue yet: a styled panel rather than an empty box. */}
      <div className={bundle.art ? 'bundle-hero' : 'bundle-hero bundle-hero-pending'} style={bundle.art ? { backgroundImage: `url(${bundle.art})` } : undefined}>
        <div className="bundle-info">
          <span className="eyebrow" title={`Ends ${localDateTime(bundle.endsAt)}`}>Featured · {bundle.endsAt > now ? `${formatLeft(bundle.endsAt - now)} left` : 'ended'}</span>
          <h2 className="display">{bundle.name}</h2>
          <Price amount={bundle.price} base={bundle.basePrice} icon={icon} />
          {!bundle.art && <span className="bundle-new">New release · art not published yet</span>}
        </div>
      </div>
      <div className="bundle-items">
        {bundle.items.map((item, i) => (
          <button key={i} className={item.pending ? 'bundle-item pending' : 'bundle-item'} disabled={!item.skin} onClick={() => item.skin && onOpen(item.skin)}>
            <span className="thumb">
              {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="thumb-kind" aria-hidden>{item.name.charAt(0)}</span>}
              {item.pending && <i className="new-flag">New</i>}
            </span>
            <span className="bundle-item-name">{item.name}</span>
            <Price amount={item.price} icon={icon} />
          </button>
        ))}
      </div>
    </section>
  );
}

export default function StoreTab({ user }: { user: UserState }) {
  // Starts from what the tab showed last time, so coming back to it paints once, already full.
  const [shop, setShop] = useState<ShopView | null>(() => peek<ShopView>('shop'));
  const [error, setError] = useState<{ message: string; relinkNeeded: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState<'shop' | 'bundles' | 'history'>('shop');
  const [accessory, setAccessory] = useState<AccessoryView | null>(null);
  const closeAccessory = useCallback(() => setAccessory(null), []);
  const now = useNow();

  const hasData = useRef(false);
  useEffect(() => { hasData.current = shop !== null; }, [shop]);

  // Loads you didn't start (mount, return from background, timers) run silently while there's
  // something on screen: indicators are for waits you'd notice, not for checks behind the scenes.
  const load = useCallback(async (refresh = false, quiet = false) => {
    // The shop only changes at a rotation: coming back to the tab within five minutes, and
    // before the offers run out, needs no request at all.
    const kept = refresh ? null : recall<ShopView>('shop', 5 * 60_000);
    if (kept && Date.now() < kept.daily.endsAt) {
      setShop(kept);
      return true;
    }
    if (!quiet) setLoading(true);
    let ok = true;
    try {
      const res = await fetch(`/api/shop${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError({ message: data.error, relinkNeeded: data.relinkNeeded });
        return false;
      } else {
        setShop(data);
        remember('shop', data);
        setError(null);
        ok = !data.problem;
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
      }
    } catch {
      setError({ message: 'Offline — showing the last shop saved on this device.', relinkNeeded: false });
      return false;
    } finally {
      setLoading(false);
    }
    return ok;
  }, []);

  useEffect(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      // Instant paint from the last saved shop; localStorage isn't readable during SSR.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (cached && !peek('shop')) setShop(JSON.parse(cached));
    } catch {}
    load(false, hasData.current);
  }, [load]);

  // An installed app resumes where it was left, sometimes days later: check again on return.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && load(false, hasData.current);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Re-fetch shortly after the daily reset while the app is open.
  const resetAt = shop?.daily.endsAt;
  useEffect(() => {
    if (!resetAt) return;
    const t = setTimeout(() => load(false, hasData.current), Math.max(resetAt - Date.now(), 0) + 15_000);
    return () => clearTimeout(t);
  }, [resetAt, load]);

  const problem = error ?? shop?.problem;
  const vp = shop?.icons.vp ?? null;

  return (
    <main className="wrap">
      <header className="topbar">
        <h1 className="display">{page === 'bundles' ? 'Bundles' : page === 'history' ? 'Shop history' : 'Store'}</h1>
        {shop?.wallet && (
          <div className="wallet">
            <span className="price">{shop.icons.vp && <img src={shop.icons.vp} alt="VP" />}{shop.wallet.vp.toLocaleString()}</span>
            <span className="price">{shop.icons.rad && <img src={shop.icons.rad} alt="Radianite" />}{shop.wallet.rad.toLocaleString()}</span>
            <span className="price">{shop.icons.kc && <img src={shop.icons.kc} alt="Kingdom Credits" />}{shop.wallet.kc.toLocaleString()}</span>
          </div>
        )}
<RefreshButton onRefresh={() => load(true)} busy={loading} what="Shop" updatedAt={shop?.fetchedAt} />
      </header>
      {loading && <div className="loadbar" role="progressbar" aria-label="Loading the shop" />}

      {problem && (
        <div className={`notice ${problem.relinkNeeded ? 'notice-red' : ''}`}>
          {problem.relinkNeeded
            ? <>Riot sign-in expired. On your PC run <code>npm run link</code> in the <code>web</code> folder, then refresh.</>
            : problem.message}
        </div>
      )}

      {page === 'bundles' && <BundleArchive user={user} onBack={() => setPage('shop')} />}
      {page === 'history' && <ShopHistory user={user} onBack={() => setPage('shop')} />}

      {page === 'shop' && !shop && !problem && <div className="loading">Loading shop…</div>}

      {page === 'shop' && shop && (
        <>
          {shop.bundles.length > 0 && (
            <div className={`bundles ${shop.bundles.length > 1 ? 'bundles-multi' : ''}`}>
              {shop.bundles.map(b => <Bundle key={b.id} bundle={b} icon={vp} now={now} onOpen={user.open} />)}
            </div>
          )}

          <section>
            <div className="section-head">
              <h2 className="display">Daily Offers</h2>
              <span className="countdown">
                {/* Past the reset the new offers are out, whether or not this screen has them yet. */}
                {shop.daily.endsAt > now ? <>Resets in <strong>{formatLeft(shop.daily.endsAt - now)}</strong></> : <strong>New offers are out</strong>}
                <small>at {localTime(shop.daily.endsAt)}</small>
              </span>
            </div>
            <div className="grid">
              {shop.daily.offers.map(o => <OfferCard key={o.skin.id} offer={o} icon={vp} user={user} />)}
            </div>
          </section>

          {shop.nightMarket && (
            <section>
              <div className="section-head">
                <h2 className="display">Night Market</h2>
                <span className="countdown">
                  {shop.nightMarket.endsAt > now ? <>Ends in <strong>{formatLeft(shop.nightMarket.endsAt - now)}</strong></> : <strong>Ended</strong>}
                  <small>{localDateTime(shop.nightMarket.endsAt)}</small>
                </span>
              </div>
              <div className="grid grid-nm">
                {shop.nightMarket.offers.map(o => <OfferCard key={o.skin.id} offer={o} icon={vp} user={user} />)}
              </div>
            </section>
          )}

          {shop.accessories && shop.accessories.offers.length > 0 && (
            <section>
              <div className="section-head">
                <h2 className="display">Accessories</h2>
                <span className="countdown">
                  {shop.accessories.endsAt > now ? <>Resets in <strong>{formatLeft(shop.accessories.endsAt - now)}</strong></> : <strong>New accessories are out</strong>}
                  <small>{localDateTime(shop.accessories.endsAt)}</small>
                </span>
              </div>
              <div className="acc-grid">
                {shop.accessories.offers.map(a => <AccessoryCard key={a.id} item={a} icon={shop.icons.kc} onOpen={() => setAccessory(a)} />)}
              </div>
            </section>
          )}

          <div className="row-buttons">
            <button className="btn" onClick={() => setPage('bundles')}>Every bundle ever released</button>
            {/* Opened from the foot of the shop: start it at the top. */}
            <button className="btn" onClick={() => { setPage('history'); window.scrollTo(0, 0); }}>Shop history</button>
          </div>

          <p className="footnote">Updated {localDateTime(shop.fetchedAt)}</p>
        </>
      )}
      {accessory && <AccessorySheet item={accessory} icon={shop?.icons.kc ?? null} onClose={closeAccessory} />}
    </main>
  );
}
