// Shop history: every daily rotation on record, boiled down to how often each skin came up,
// plus when each Night Market, featured bundle and Accessories rotation ran. Storage can't list keys and every read
// is a database round trip in production, so the daily snapshots (history/<date>.json) are
// folded into one small aggregate, shop-history.json, as they're written — and rebuilt from
// them only when that aggregate is missing.
import { readJson, writeJson } from './storage';
import { CURRENCY } from './riot';
import { bundleNameFrom, getBundleMeta, getCatalog, itemKind, resolveItem, riotNames, type Catalog } from './catalog';
import { getOwned, getWishlist } from './user';
import type { Snapshot } from './shop';
import type { RawOffer } from './raw-types';
import type { HistorySkin, ShopHistoryView } from './view-types';

export const HISTORY_KEY = 'shop-history.json';
// 2: Accessories rotations (a rebuild reads them back out of the daily files).
const VERSION = 2;
/** The day shop.ts started keeping a snapshot a day; there are no files before it. */
const FIRST_DAY = '2026-09-19';
/** A rebuild reads at most this many days back (the newest ones), in batches of READ_BATCH. */
const MAX_REBUILD_DAYS = 730;
const READ_BATCH = 20;
const DAY = 86_400_000;
const HOUR = 3_600_000;

interface Run { key: string; first: string; last: string; endsAt: number }

export interface ShopHistory {
  v: typeof VERSION;
  /** Every daily rotation counted, by the UTC date it started. A date already here is never counted again. */
  days: string[];
  /** By skin-level id, as Riot's offers name them. */
  skins: Record<string, { n: number; first: string; last: string; price: number | null }>;
  nightMarkets: (Run & { offers: { id: string; price: number | null; base: number | null; pct: number | null }[] })[];
  bundles: (Run & { id: string; price: number | null; skins: string[] })[];
  /** Accessories tab rotations; `type` is Riot's item type id, `price` in Kingdom Credits. */
  accessories: (Run & { offers: { id: string; type: string; price: number | null }[] })[];
}

const SKIN_ITEM = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';
const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10);
// Riot counts down in seconds and we add them to our own clock, so the same end time drifts by a
// few seconds between snapshots: the hour is what identifies it.
const toHour = (t: number) => Math.round(t / HOUR) * HOUR;
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
// Prices are claims from Riot: anything that isn't a sane number is stored as unknown, not as 0.
const price = (cost: unknown, currency: string = CURRENCY.VP): number | null => {
  const n = (cost as Record<string, unknown> | null | undefined)?.[currency];
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};
const offerItem = (o: RawOffer | null | undefined): string | null => {
  const id = o?.Rewards?.[0]?.ItemID ?? o?.OfferID;
  return typeof id === 'string' && id ? id : null;
};

const empty = (): ShopHistory => ({ v: VERSION, days: [], skins: {}, nightMarkets: [], bundles: [], accessories: [] });

/**
 * The day a snapshot's daily offers belong to: the UTC date that rotation started, read from when
 * it ends. A fetch just before a reset and one just after it are different shops, whatever the
 * clock says; falls back to the fetch date when Riot didn't say.
 */
function dayOf(snap: Snapshot): string {
  const left = snap.storefront.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds;
  return positive(left) && left <= DAY / 1000 ? isoDate(toHour(snap.fetchedAt + left * 1000) - DAY) : isoDate(snap.fetchedAt);
}

/** Marks a run (a Night Market, a bundle) as on sale that day, starting it if it's new. */
function sighting<T extends Run>(runs: T[], day: string, key: string, create: () => T) {
  const run = runs.find(r => r.key === key);
  if (!run) {
    runs.push(create());
    runs.sort((a, b) => a.first.localeCompare(b.first));
  } else {
    if (day < run.first) run.first = day;
    if (day > run.last) run.last = day;
  }
}

/**
 * Folds one snapshot into the aggregate. Re-adding a day already counted changes nothing.
 * False, with nothing changed, for anything that isn't a readable shop.
 */
export function addSnapshot(hist: ShopHistory, snap: Snapshot): boolean {
  const sf = snap?.storefront;
  const offers = sf?.SkinsPanelLayout?.SingleItemStoreOffers;
  if (!positive(snap?.fetchedAt) || !Array.isArray(offers)) return false;
  const ids = [...new Set(offers.map(offerItem).filter((id): id is string => id !== null))];
  if (ids.length === 0) return false;
  const day = dayOf(snap);

  // A second refresh on the same day (the refresh button, a bundle rotating mid-day) sees the same
  // daily offers: they count once per day.
  if (!hist.days.includes(day)) {
    for (const id of ids) {
      const cost = price(offers.find(o => offerItem(o) === id)?.Cost);
      const seen = hist.skins[id];
      if (!seen) hist.skins[id] = { n: 1, first: day, last: day, price: cost };
      else {
        seen.n += 1;
        if (day < seen.first) seen.first = day;
        if (day >= seen.last) {
          seen.last = day;
          seen.price = cost ?? seen.price;
        }
      }
    }
    hist.days.push(day);
    hist.days.sort();
  }

  // Night Markets and bundles run for days: one entry per run, known by when it ends.
  const bonus = sf.BonusStore;
  if (bonus && Array.isArray(bonus.BonusStoreOffers) && positive(bonus.BonusStoreRemainingDurationInSeconds)) {
    const endsAt = toHour(snap.fetchedAt + bonus.BonusStoreRemainingDurationInSeconds * 1000);
    sighting(hist.nightMarkets, day, String(endsAt), () => ({
      key: String(endsAt), first: day, last: day, endsAt,
      offers: bonus.BonusStoreOffers.flatMap(b => {
        const id = offerItem(b?.Offer);
        return id ? [{ id, price: price(b.DiscountCosts), base: price(b.Offer.Cost), pct: positive(b.DiscountPercent) ? b.DiscountPercent : null }] : [];
      }),
    }));
  }
  const featured = sf.FeaturedBundle;
  for (const b of featured?.Bundles ?? [featured?.Bundle]) {
    if (typeof b?.DataAssetID !== 'string' || !positive(b.DurationRemainingInSeconds)) continue;
    const endsAt = toHour(snap.fetchedAt + b.DurationRemainingInSeconds * 1000);
    const items = Array.isArray(b.Items) ? b.Items : [];
    sighting(hist.bundles, day, `${b.DataAssetID}@${endsAt}`, () => ({
      key: `${b.DataAssetID}@${endsAt}`, id: b.DataAssetID, first: day, last: day, endsAt,
      price: price(b.TotalDiscountedCost),
      skins: items.filter(i => i?.Item?.ItemTypeID === SKIN_ITEM).map(i => i.Item.ItemID),
    }));
  }
  const acc = sf.AccessoryStore;
  if (acc && Array.isArray(acc.AccessoryStoreOffers) && positive(acc.AccessoryStoreRemainingDurationInSeconds)) {
    const endsAt = toHour(snap.fetchedAt + acc.AccessoryStoreRemainingDurationInSeconds * 1000);
    sighting(hist.accessories, day, String(endsAt), () => ({
      key: String(endsAt), first: day, last: day, endsAt,
      offers: acc.AccessoryStoreOffers.flatMap(a => {
        const reward = a?.Offer?.Rewards?.[0];
        return typeof reward?.ItemID === 'string' && typeof reward.ItemTypeID === 'string'
          ? [{ id: reward.ItemID, type: reward.ItemTypeID, price: price(a.Offer.Cost, CURRENCY.KC) }]
          : [];
      }),
    }));
  }
  return true;
}

/**
 * Rebuilds the aggregate from the daily files, oldest first, and stores it. A read that fails
 * fails the whole rebuild, so a hiccup can't leave a day out for good; a day with no file, or
 * one that isn't a shop, is skipped.
 */
export async function rebuildHistory(now = Date.now()): Promise<ShopHistory> {
  const hist = empty();
  const dates: string[] = [];
  const from = Math.max(Date.parse(FIRST_DAY), Date.parse(isoDate(now)) - (MAX_REBUILD_DAYS - 1) * DAY);
  for (let t = from; t <= now; t += DAY) dates.push(isoDate(t));
  for (let i = 0; i < dates.length; i += READ_BATCH) {
    const snaps = await Promise.all(dates.slice(i, i + READ_BATCH).map(d => readJson<Snapshot>(`history/${d}.json`)));
    for (const snap of snaps) if (snap) addSnapshot(hist, snap);
  }
  await writeJson(HISTORY_KEY, hist);
  return hist;
}

async function loadHistory(now: number): Promise<ShopHistory> {
  const stored = await readJson<ShopHistory>(HISTORY_KEY);
  return stored?.v === VERSION && Array.isArray(stored.days) && Array.isArray(stored.accessories) ? stored : rebuildHistory(now);
}

/** Adds a snapshot shop.ts has just stored (its daily file already written). */
export async function recordSnapshot(snap: Snapshot) {
  const hist = await loadHistory(snap.fetchedAt);
  if (addSnapshot(hist, snap)) await writeJson(HISTORY_KEY, hist);
}

export async function getShopHistory(now = Date.now()): Promise<ShopHistoryView> {
  const [hist, catalog, wishlist, owned] = await Promise.all([loadHistory(now), getCatalog(), getWishlist(), getOwned()]);
  return buildView(hist, catalog, wishlist, new Set(owned), now);
}

async function buildView(hist: ShopHistory, catalog: Catalog, wishlist: string[], owned: Set<string>, now: number): Promise<ShopHistoryView> {
  const levelIds = [...Object.keys(hist.skins), ...hist.nightMarkets.flatMap(m => m.offers.map(o => o.id))];
  // A skin newer than valorant-api's catalogue is named from Riot's own list (fetched only then).
  const names = levelIds.some(id => catalog.skin(id).pending) ? await riotNames() : new Map<string, string>();
  const lite = (levelId: string): HistorySkin => {
    const s = catalog.skin(levelId, names.get(levelId.toLowerCase()));
    return { id: s.id, name: s.name, image: s.image, tier: s.tier, owned: owned.has(s.id), ...(s.pending && { pending: true }) };
  };

  const skins = Object.entries(hist.skins)
    .map(([id, s]) => ({ ...lite(id), price: s.price, count: s.n, first: s.first, last: s.last }))
    .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));

  const tiers = new Map<string, ShopHistoryView['tiers'][number]>();
  for (const s of skins) {
    const key = s.tier?.name ?? '';
    const row = tiers.get(key) ?? { tier: s.tier, prices: [], count: 0 };
    row.count += s.count;
    if (s.price !== null && !row.prices.includes(s.price)) row.prices.push(s.price);
    tiers.set(key, row);
  }
  for (const row of tiers.values()) row.prices.sort((a, b) => a - b);

  const nightMarkets = [...hist.nightMarkets].reverse().map(m => ({
    first: m.first, last: m.last, endsAt: m.endsAt,
    offers: m.offers.map(o => ({ ...lite(o.id), price: o.price, basePrice: o.base, discountPercent: o.pct })),
  }));

  const today = Date.parse(isoDate(now));
  const byId = new Map(skins.map(s => [s.id, s]));
  const wished = wishlist.flatMap(id => {
    const seen = byId.get(id);
    const skin = seen ?? catalog.skinByUuid(id);
    if (!skin) return [];
    const { name, image, tier } = skin;
    return [{
      id, name, image, tier, owned: owned.has(id),
      count: seen?.count ?? 0,
      last: seen?.last ?? null,
      daysAgo: seen ? Math.round((today - Date.parse(seen.last)) / DAY) : null,
      // Counts are the daily shop's; a Night Market offer is said separately rather than hidden.
      nightMarket: nightMarkets.find(m => m.offers.some(o => o.id === id))?.last ?? null,
    }];
  }).sort((a, b) => (a.daysAgo ?? Infinity) - (b.daysAgo ?? Infinity) || a.name.localeCompare(b.name));

  const bundles = await Promise.all([...hist.bundles].reverse().map(async b => {
    const meta = await getBundleMeta(b.id);
    const skinNames = b.skins.map(id => lite(id).name).filter(n => n !== 'New skin');
    return {
      // valorant-api lags new releases: name it from its skins until it catches up.
      name: meta.name ?? bundleNameFrom(catalog, skinNames) ?? 'New bundle',
      art: meta.art, first: b.first, last: b.last, endsAt: b.endsAt, price: b.price,
    };
  }));

  const accessories = await Promise.all([...hist.accessories].reverse().map(async a => ({
    first: a.first, last: a.last, endsAt: a.endsAt,
    offers: await Promise.all(a.offers.map(async o => {
      const item = await resolveItem(catalog, o.type, o.id);
      return { id: o.id, kind: itemKind(o.type), name: item.name, image: item.image, views: item.views ?? [], price: o.price, ...(item.pending && { pending: true }) };
    })),
  })));

  return {
    days: hist.days.length,
    from: hist.days[0] ?? null,
    to: hist.days.at(-1) ?? null,
    skins,
    tiers: [...tiers.values()].sort((a, b) => (a.prices[0] ?? Infinity) - (b.prices[0] ?? Infinity)),
    wishlist: wished,
    nightMarkets,
    bundles,
    accessories,
  };
}
