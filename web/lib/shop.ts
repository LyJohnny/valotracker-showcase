// Shop snapshot lifecycle: serve the stored snapshot, refresh from Riot only when it has expired.
import { readJson, readSecret, writeJson, writeSecret } from './storage';
import * as riot from './riot';
import { CURRENCY, RelinkNeededError, type Cookie } from './riot';
import { bundleNameFrom, getCatalog, getBundleMeta, itemKind, resolveItem, riotNames } from './catalog';
import { setOwned } from './user';
import { recordSnapshot } from './shop-history';
import type { RawOffer, RawStorefront } from './raw-types';
import type { OfferView, ShopView } from './view-types';

interface Session {
  linkedAt: string;
  lastRefresh: string | null;
  cookies: Cookie[];
  puuid?: string;
  region?: string;
  shard?: string;
}

export interface Snapshot {
  fetchedAt: number;
  nextChangeAt: number;
  storefront: RawStorefront;
  wallet: Record<string, number> | null;
}

const MIN_FORCE_INTERVAL = 60_000;
let inflight: Promise<Snapshot> | null = null;

export interface RiotSession extends riot.RiotContext {
  region: string;
}

// Access tokens last an hour; reusing one across requests keeps Riot traffic low.
let tokens: { session: RiotSession; expires: number } | null = null;

/** Fresh Riot tokens for the linked account, reusing the cached ones while valid. */
export async function riotContext(): Promise<RiotSession> {
  if (tokens && Date.now() < tokens.expires) return tokens.session;

  const session = await readSecret<Session>('session.json');
  if (!session) throw new RelinkNeededError('No Riot session yet — run `npm run link` on your PC.');

  const { accessToken, idToken } = await riot.cookieReauth(session.cookies);
  session.lastRefresh = new Date().toISOString();
  const puuid = riot.puuidFromToken(accessToken);
  if (!session.shard || session.puuid !== puuid) Object.assign(session, { puuid }, await riot.getShard(accessToken, idToken));
  // Persist rotated cookies before anything else can fail.
  await writeSecret('session.json', session);

  const [entitlements, clientVersion] = await Promise.all([riot.getEntitlements(accessToken), riot.getClientVersion()]);
  const ctx: RiotSession = {
    accessToken,
    entitlements,
    clientVersion,
    shard: session.shard!,
    region: session.region ?? session.shard!,
    puuid,
  };
  tokens = { session: ctx, expires: Date.now() + 50 * 60_000 };
  return ctx;
}

const SKIN_ITEM = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';
const bundlesOf = (sf: RawStorefront) => sf.FeaturedBundle.Bundles ?? [sf.FeaturedBundle.Bundle];

function nextChange(sf: RawStorefront, at: number) {
  // Asked right at the reset, Riot can still serve the old shop with nothing left on it: ask again soon.
  if (!(sf.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds > 0)) return at + 60_000;
  const secs = [
    sf.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds,
    ...bundlesOf(sf).map(b => b.DurationRemainingInSeconds),
    ...(sf.BonusStore ? [sf.BonusStore.BonusStoreRemainingDurationInSeconds] : []),
    ...(sf.AccessoryStore ? [sf.AccessoryStore.AccessoryStoreRemainingDurationInSeconds] : []),
  ].filter(s => s > 0);
  // Small margin so we don't ask Riot a moment before it rotates.
  return at + Math.min(...secs) * 1000 + 5_000;
}

async function refresh(): Promise<Snapshot> {
  const ctx = await riotContext();
  const session = await readSecret<Session>('session.json');
  const [storefront, wallet, ownedLevels, riotId] = await Promise.all([
    riot.getStorefront(ctx),
    riot.getWallet(ctx).catch(() => null),
    riot.getOwnedSkinLevels(ctx).catch(() => null),
    riot.getRiotId(ctx).catch(() => null),
  ]);
  if (ownedLevels) {
    const catalog = await getCatalog();
    await setOwned(catalog.skinsForLevels(ownedLevels));
  }
  await writeJson('account.json', {
    ...riotId,
    region: ctx.region,
    shard: ctx.shard,
    linkedAt: session?.linkedAt,
    lastRefresh: session?.lastRefresh ?? new Date().toISOString(),
  });

  const fetchedAt = Date.now();
  const snap: Snapshot = { fetchedAt, nextChangeAt: nextChange(storefront, fetchedAt), storefront, wallet };
  await writeJson('latest.json', snap);
  await writeJson(`history/${new Date(fetchedAt).toISOString().slice(0, 10)}.json`, snap);
  // The history view is extra: a failure there must not cost the shop its refresh.
  await recordSnapshot(snap).catch(e => console.error('[shop-history]', e));
  return snap;
}

export async function getShop({ force = false } = {}): Promise<ShopView> {
  let snap = await readJson<Snapshot>('latest.json');
  const due = !snap || Date.now() >= snap.nextChangeAt || (force && Date.now() - snap.fetchedAt > MIN_FORCE_INTERVAL);
  let problem: ShopView['problem'] = null;
  if (due) {
    try {
      snap = await (inflight ??= refresh().finally(() => (inflight = null)));
    } catch (e) {
      if (!snap) throw e;
      problem = { message: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError };
    }
  }
  return buildView(snap!, problem);
}

async function buildView(snap: Snapshot, problem: ShopView['problem']): Promise<ShopView> {
  const catalog = await getCatalog();
  const { storefront: sf, fetchedAt } = snap;
  const endsAt = (secs: number) => fetchedAt + secs * 1000;
  // A skin newer than valorant-api's catalogue is named from Riot's own list (fetched only then).
  const needsNames = [...sf.SkinsPanelLayout.SingleItemStoreOffers, ...(sf.BonusStore?.BonusStoreOffers.map(b => b.Offer) ?? [])]
    .some(o => catalog.skin(o.Rewards[0]?.ItemID ?? o.OfferID).pending);
  const names = needsNames ? await riotNames() : new Map<string, string>();
  const offer = (o: RawOffer, price = o.Cost[CURRENCY.VP] ?? 0): OfferView => {
    const id = o.Rewards[0]?.ItemID ?? o.OfferID;
    return { skin: catalog.skin(id, names.get(id.toLowerCase())), price };
  };

  const bundles = await Promise.all(
    bundlesOf(sf)
      .filter(b => endsAt(b.DurationRemainingInSeconds) > Date.now())
      .map(async b => {
        const meta = await getBundleMeta(b.DataAssetID);
        const items = await Promise.all(b.Items.map(async i => ({
          ...(await resolveItem(catalog, i.Item.ItemTypeID, i.Item.ItemID)),
          price: i.DiscountedPrice,
          basePrice: i.BasePrice,
        })));
        const skinNames = items.filter((_, n) => b.Items[n].Item.ItemTypeID === SKIN_ITEM).map(i => i.name).filter(n => n !== 'New skin');
        return {
          id: b.ID,
          // valorant-api lags new releases: name it from its skins until it catches up.
          name: meta.name ?? bundleNameFrom(catalog, skinNames) ?? 'New bundle',
          art: meta.art,
          price: b.TotalDiscountedCost?.[CURRENCY.VP] ?? items.reduce((a, i) => a + i.price, 0),
          basePrice: b.TotalBaseCost?.[CURRENCY.VP] ?? items.reduce((a, i) => a + i.basePrice, 0),
          endsAt: endsAt(b.DurationRemainingInSeconds),
          items,
        };
      }),
  );

  const acc = sf.AccessoryStore;
  const accessories = acc && endsAt(acc.AccessoryStoreRemainingDurationInSeconds) > Date.now()
    ? {
        endsAt: endsAt(acc.AccessoryStoreRemainingDurationInSeconds),
        offers: await Promise.all(acc.AccessoryStoreOffers.flatMap(({ Offer: o }) => {
          const reward = o.Rewards[0];
          if (!reward) return [];
          return [resolveItem(catalog, reward.ItemTypeID, reward.ItemID).then(item => ({
            id: reward.ItemID,
            kind: itemKind(reward.ItemTypeID),
            name: item.name,
            image: item.image,
            views: item.views ?? [],
            price: o.Cost[CURRENCY.KC] ?? 0,
            ...(reward.Quantity > 1 && { quantity: reward.Quantity }),
            ...(item.pending && { pending: true }),
          }))];
        })),
      }
    : null;

  const bonus = sf.BonusStore;
  return {
    fetchedAt,
    problem,
    daily: {
      offers: sf.SkinsPanelLayout.SingleItemStoreOffers.map(o => offer(o)),
      endsAt: endsAt(sf.SkinsPanelLayout.SingleItemOffersRemainingDurationInSeconds),
    },
    bundles,
    nightMarket: bonus && endsAt(bonus.BonusStoreRemainingDurationInSeconds) > Date.now()
      ? {
          endsAt: endsAt(bonus.BonusStoreRemainingDurationInSeconds),
          offers: bonus.BonusStoreOffers.map(b => ({
            ...offer(b.Offer, b.DiscountCosts[CURRENCY.VP]),
            basePrice: b.Offer.Cost[CURRENCY.VP],
            discountPercent: b.DiscountPercent,
          })),
        }
      : null,
    accessories,
    wallet: snap.wallet && { vp: snap.wallet[CURRENCY.VP] ?? 0, rad: snap.wallet[CURRENCY.RAD] ?? 0, kc: snap.wallet[CURRENCY.KC] ?? 0 },
    icons: { vp: catalog.currencyIcon(CURRENCY.VP), rad: catalog.currencyIcon(CURRENCY.RAD), kc: catalog.currencyIcon(CURRENCY.KC) },
  };
}
