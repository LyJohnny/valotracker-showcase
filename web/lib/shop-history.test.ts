import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);

import { fakeStorage, resetWorld, world } from './test-riot';
import { HISTORY_KEY, getShopHistory, recordSnapshot, type ShopHistory } from './shop-history';
import type { Snapshot } from './shop';

const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
const KC = '85ca954a-41f2-ce94-9b45-8ca3dd39a00d';
const SPRAY = 'd5f120f8-ff8c-4aac-92ea-f2b5acbe9475';
const TITLE = 'de7caa6b-adf7-4588-bbd1-143831e786c6';
const BUDDY = 'dd3bf334-87f3-40bd-b043-682a57a8dc3a';
const SKIN = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';
const DAY = 86_400_000;
const tier = (uuid: string, devName: string, color: string) => ({ uuid, devName, highlightColor: `${color}ff`, displayIcon: `${devName}.png`, rank: 0 });
const skin = (name: string, tierId: string) => ({
  uuid: name, displayName: name, themeUuid: null, contentTierUuid: tierId, displayIcon: `${name}.png`, wallpaper: null, chromas: [],
  levels: [{ uuid: `${name}-l1`, displayName: name, levelItem: null, displayIcon: `${name}.png`, streamedVideo: null }],
});
const VALORANT_API: Record<string, unknown> = {
  '/v1/weapons': [{ uuid: 'vandal', displayName: 'Vandal', category: 'EEquippableCategory::Rifle', displayIcon: 'v.png', shopData: null, skins: [
    skin('Prime Vandal', 'premium'), skin('Reaver Vandal', 'premium'), skin('Ion Vandal', 'select'), skin('Oni Vandal', 'deluxe'), skin('Glitch Vandal', 'select'), skin('Spectrum Vandal', 'deluxe'),
  ] }],
  '/v1/contenttiers': [tier('select', 'Select', '5a9fe2'), tier('deluxe', 'Deluxe', '009587'), tier('premium', 'Premium', 'd1548d')],
  '/v1/currencies': [], '/v1/themes': [],
};

/** Noon UTC on a September day; the daily offers then run until the next midnight. */
const at = (day: number) => Date.UTC(2026, 8, day, 12);
const offer = (name: string, cost: number) => ({ OfferID: `${name}-l1`, Cost: { [VP]: cost }, Rewards: [{ ItemTypeID: SKIN, ItemID: `${name}-l1`, Quantity: 1 }] });

function snapshot(fetchedAt: number, daily: [string, number][], extra: { night?: string[]; nightEndsAt?: number; accessories?: [string, string, number][]; accessoriesEndAt?: number; bundle?: string; bundleEndsAt?: number; resetAt?: number } = {}): Snapshot {
  const secs = (t: number) => (t - fetchedAt) / 1000;
  const midnight = Math.ceil(fetchedAt / DAY) * DAY;
  return {
    fetchedAt,
    nextChangeAt: midnight,
    wallet: null,
    storefront: {
      FeaturedBundle: {
        BundleRemainingDurationInSeconds: 0,
        Bundle: {
          ID: 'b', DataAssetID: extra.bundle ?? 'bundle-a', CurrencyID: VP, WholesaleOnly: false,
          DurationRemainingInSeconds: secs(extra.bundleEndsAt ?? Date.UTC(2026, 9, 1)),
          Items: [{ Item: { ItemTypeID: SKIN, ItemID: 'Prime Vandal-l1', Amount: 1 }, BasePrice: 1775, CurrencyID: VP, DiscountPercent: 0, DiscountedPrice: 1775, IsPromoItem: false }],
          TotalDiscountedCost: { [VP]: 7100 },
        },
      },
      SkinsPanelLayout: {
        SingleItemOffers: daily.map(([n]) => `${n}-l1`),
        SingleItemStoreOffers: daily.map(([n, c]) => offer(n, c)),
        SingleItemOffersRemainingDurationInSeconds: secs(extra.resetAt ?? midnight),
      },
      ...(extra.night && {
        BonusStore: {
          BonusStoreRemainingDurationInSeconds: secs(extra.nightEndsAt ?? Date.UTC(2026, 9, 5)),
          BonusStoreOffers: extra.night.map((n, i) => ({ BonusOfferID: `nm-${i}`, Offer: offer(n, 1775), DiscountPercent: 30, DiscountCosts: { [VP]: 1243 } })),
        },
      }),
      ...(extra.accessories && {
        AccessoryStore: {
          StorefrontID: 'acc',
          AccessoryStoreRemainingDurationInSeconds: secs(extra.accessoriesEndAt ?? Date.UTC(2026, 8, 28)),
          AccessoryStoreOffers: extra.accessories.map(([type, id, kc]) => ({ ContractID: 'c', Offer: { OfferID: id, Cost: { [KC]: kc }, Rewards: [{ ItemTypeID: type, ItemID: id, Quantity: 1 }] } })),
        },
      }),
    },
  };
}

const stored = () => world.files.get(HISTORY_KEY) as ShopHistory;
const store = (day: number, snap: Snapshot) => world.files.set(`history/2026-09-${String(day).padStart(2, '0')}.json`, snap);

beforeEach(() => {
  resetWorld();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    // Bundles are named after their id; 'bundle-new' is one valorant-api hasn't catalogued yet.
    const bundle = path.startsWith('/v1/bundles/') ? path.split('/').pop()! : null;
    if (bundle === 'bundle-new') return { ok: false, status: 404, json: async () => ({}) };
    if (bundle) return { ok: true, status: 200, json: async () => ({ data: { displayName: bundle, displayIcon: `${bundle}.png` } }) };
    if (path === '/v1/sprays/spray-a') return { ok: true, status: 200, json: async () => ({ data: { displayName: 'Nice Spray', displayIcon: 's.png', fullTransparentIcon: 'st.png' } }) };
    if (path === '/v1/buddies') return { ok: true, status: 200, json: async () => ({ data: [{ displayName: "Jett's Windbreaker Buddy", displayIcon: 'b.png', levels: [{ uuid: 'buddy-l1', displayName: 'JettWindbreaker', displayIcon: 'bl.png' }] }] }) };
    if (path === '/v1/playertitles/title-new') return { ok: false, status: 404, json: async () => ({}) };
    if (path === '/v1/playertitles/title-a') return { ok: true, status: 200, json: async () => ({ data: { displayName: 'Title', titleText: 'Clutch King' } }) };
    return { ok: true, status: 200, json: async () => ({ data: VALORANT_API[path] ?? [] }) };
  }));
});

describe('recording the daily shop', () => {
  it('counts each skin once per day it was offered, with first and last seen', async () => {
    await recordSnapshot(snapshot(at(20), [['Prime Vandal', 1775], ['Ion Vandal', 875]]));
    await recordSnapshot(snapshot(at(21), [['Prime Vandal', 1775], ['Oni Vandal', 1275]]));
    await recordSnapshot(snapshot(at(23), [['Prime Vandal', 1775]]));
    expect(stored().days).toEqual(['2026-09-20', '2026-09-21', '2026-09-23']);
    expect(stored().skins['Prime Vandal-l1']).toEqual({ n: 3, first: '2026-09-20', last: '2026-09-23', price: 1775 });
    expect(stored().skins['Ion Vandal-l1']).toEqual({ n: 1, first: '2026-09-20', last: '2026-09-20', price: 875 });
  });

  it('does not count a day twice when the shop is refreshed again that day', async () => {
    await recordSnapshot(snapshot(at(20), [['Prime Vandal', 1775]]));
    await recordSnapshot(snapshot(at(20) + 3 * 3600_000, [['Prime Vandal', 1775]]));
    await recordSnapshot(snapshot(at(20), [['Prime Vandal', 1775]]));
    expect(stored().days).toEqual(['2026-09-20']);
    expect(stored().skins['Prime Vandal-l1'].n).toBe(1);
  });

  it('dates a shop by its rotation, not the clock: just before and just after a reset are two days', async () => {
    // A reset at 17:00 UTC: by the clock both fetches fall on the 21st, but they are two shops.
    const reset = Date.UTC(2026, 8, 21, 17);
    await recordSnapshot(snapshot(reset - 60_000, [['Prime Vandal', 1775]], { resetAt: reset }));
    await recordSnapshot(snapshot(reset + 60_000, [['Prime Vandal', 1775]], { resetAt: reset + DAY }));
    expect(stored().days).toEqual(['2026-09-20', '2026-09-21']);
    expect(stored().skins['Prime Vandal-l1'].n).toBe(2);
  });

  it('logs a Night Market once for its whole run, and a bundle that returns later as a second run', async () => {
    await recordSnapshot(snapshot(at(20), [['Ion Vandal', 875]], { night: ['Reaver Vandal'], bundleEndsAt: Date.UTC(2026, 8, 22) }));
    await recordSnapshot(snapshot(at(21), [['Ion Vandal', 875]], { night: ['Reaver Vandal'], bundleEndsAt: Date.UTC(2026, 8, 22) }));
    await recordSnapshot(snapshot(at(24), [['Ion Vandal', 875]], { bundleEndsAt: Date.UTC(2026, 9, 3) }));
    expect(stored().nightMarkets).toHaveLength(1);
    expect(stored().nightMarkets[0]).toMatchObject({ first: '2026-09-20', last: '2026-09-21', offers: [{ id: 'Reaver Vandal-l1', price: 1243, base: 1775, pct: 30 }] });
    expect(stored().bundles.map(b => [b.id, b.first, b.last])).toEqual([['bundle-a', '2026-09-20', '2026-09-21'], ['bundle-a', '2026-09-24', '2026-09-24']]);
  });

  it('logs an Accessories rotation once for its whole week, with Kingdom Credit prices', async () => {
    const acc: [string, string, number][] = [[SPRAY, 'spray-a', 2000], [TITLE, 'title-a', 1500]];
    await recordSnapshot(snapshot(at(20), [['Ion Vandal', 875]], { accessories: acc }));
    await recordSnapshot(snapshot(at(21), [['Ion Vandal', 875]], { accessories: acc }));
    await recordSnapshot(snapshot(at(24), [['Ion Vandal', 875]], { accessories: [[SPRAY, 'spray-a', 2000]], accessoriesEndAt: Date.UTC(2026, 9, 5) }));
    expect(stored().accessories.map(a => [a.first, a.last, a.offers.length])).toEqual([['2026-09-20', '2026-09-21', 2], ['2026-09-24', '2026-09-24', 1]]);
    expect(stored().accessories[0].offers[0]).toEqual({ id: 'spray-a', type: SPRAY, price: 2000 });
  });

  it('ignores snapshots that are not a shop, and stores a nonsense price as unknown', async () => {
    await recordSnapshot({ fetchedAt: at(20), storefront: {} } as unknown as Snapshot);
    await recordSnapshot({ fetchedAt: at(20), storefront: { SkinsPanelLayout: { SingleItemStoreOffers: [{ Rewards: [] }] } } } as unknown as Snapshot);
    expect(stored().days).toEqual([]);
    await recordSnapshot(snapshot(at(20), [['Ion Vandal', -5]]));
    expect(stored().skins['Ion Vandal-l1'].price).toBeNull();
  });
});

describe('rebuilding from the daily files', () => {
  it('rebuilds when the aggregate is missing, skipping missing and garbage days', async () => {
    store(19, snapshot(at(19), [['Prime Vandal', 1775]]));
    store(20, snapshot(at(20), [['Prime Vandal', 1775], ['Ion Vandal', 875]], { night: ['Reaver Vandal'] }));
    // 21: no file (the cron didn't run). 22: not a shop at all. 23: a shop with no offers.
    world.files.set('history/2026-09-22.json', 'garbage');
    store(23, snapshot(at(23), []));
    store(24, snapshot(at(24), [['Prime Vandal', 1775]]));

    const view = await getShopHistory(at(26));
    expect(view).toMatchObject({ days: 3, from: '2026-09-19', to: '2026-09-24' });
    expect(view.skins[0]).toMatchObject({ id: 'Prime Vandal', name: 'Prime Vandal', count: 3, first: '2026-09-19', last: '2026-09-24' });
    expect(view.nightMarkets).toHaveLength(1);
    expect(stored().days).toEqual(['2026-09-19', '2026-09-20', '2026-09-24']);
  });

  it('reads nothing before the first day snapshots were kept, and is not redone once stored', async () => {
    store(24, snapshot(at(24), [['Prime Vandal', 1775]]));
    fakeStorage.readJson.mockClear();
    await getShopHistory(at(26));
    const reads = fakeStorage.readJson.mock.calls.map(([k]) => k).filter(k => k.startsWith('history/'));
    expect(reads).toEqual([19, 20, 21, 22, 23, 24, 25, 26].map(d => `history/2026-09-${d}.json`));
    store(25, snapshot(at(25), [['Ion Vandal', 875]]));
    expect((await getShopHistory(at(26))).days).toBe(1);
  });

  it('adds the new day to a missing aggregate along with everything before it', async () => {
    store(20, snapshot(at(20), [['Prime Vandal', 1775]]));
    const today = snapshot(at(21), [['Prime Vandal', 1775]]);
    store(21, today);
    await recordSnapshot(today);
    expect(stored().days).toEqual(['2026-09-20', '2026-09-21']);
    expect(stored().skins['Prime Vandal-l1'].n).toBe(2);
  });
});

describe('the view', () => {
  beforeEach(async () => {
    await recordSnapshot(snapshot(at(20), [['Prime Vandal', 1775], ['Ion Vandal', 875]]));
    await recordSnapshot(snapshot(at(22), [['Prime Vandal', 1775], ['Oni Vandal', 1275], ['Reaver Vandal', 1775]]));
    await recordSnapshot(snapshot(at(23), [['Glitch Vandal', 875]], { bundle: 'bundle-b', bundleEndsAt: Date.UTC(2026, 9, 7) }));
  });

  it('tells a wishlist skin last seen apart from one not seen yet', async () => {
    world.files.set('wishlist.json', ['Ion Vandal', 'unknown-skin', 'Prime Vandal', 'Oni Vandal']);
    const { wishlist, days } = await getShopHistory(at(26));
    expect(days).toBe(3);
    expect(wishlist.map(w => [w.id, w.count, w.last, w.daysAgo])).toEqual([
      ['Oni Vandal', 1, '2026-09-22', 4],
      ['Prime Vandal', 2, '2026-09-22', 4],
      ['Ion Vandal', 1, '2026-09-20', 6],
    ]);
  });

  it('lists a wishlist skin never offered as not seen, with its name and art', async () => {
    world.files.set('wishlist.json', ['Spectrum Vandal', 'Ion Vandal', 'unknown-skin']);
    const { wishlist } = await getShopHistory(at(26));
    expect(wishlist).toEqual([
      expect.objectContaining({ id: 'Ion Vandal', count: 1, daysAgo: 6 }),
      { id: 'Spectrum Vandal', name: 'Spectrum Vandal', image: 'Spectrum Vandal.png', tier: expect.objectContaining({ name: 'Deluxe' }), owned: false, count: 0, last: null, daysAgo: null, nightMarket: null },
    ]);
  });

  it('says when a wishlist skin missing from the daily shop was in a Night Market', async () => {
    await recordSnapshot(snapshot(at(24), [['Ion Vandal', 875]], { night: ['Spectrum Vandal'] }));
    await recordSnapshot(snapshot(at(25), [['Ion Vandal', 875]], { night: ['Spectrum Vandal'] }));
    world.files.set('wishlist.json', ['Spectrum Vandal']);
    const { wishlist } = await getShopHistory(at(26));
    expect(wishlist[0]).toMatchObject({ id: 'Spectrum Vandal', count: 0, last: null, nightMarket: '2026-09-25' });
  });

  it('flags owned skins, in the list and on the wishlist', async () => {
    world.files.set('owned.json', ['Prime Vandal', 'Glitch Vandal']);
    world.files.set('wishlist.json', ['Glitch Vandal']);
    const view = await getShopHistory(at(26));
    expect(view.skins.map(s => [s.id, s.owned])).toEqual([
      ['Prime Vandal', true], ['Glitch Vandal', true], ['Oni Vandal', false], ['Reaver Vandal', false], ['Ion Vandal', false],
    ]);
    expect(view.wishlist[0]).toMatchObject({ id: 'Glitch Vandal', owned: true });
  });

  it('names logged Accessories rotations newest first, by kind', async () => {
    await recordSnapshot(snapshot(at(24), [['Ion Vandal', 875]], { accessories: [[SPRAY, 'spray-a', 2000], [BUDDY, 'buddy-l1', 5500], [TITLE, 'title-a', 1500], [TITLE, 'title-new', 1500]] }));
    const { accessories } = await getShopHistory(at(26));
    expect(accessories).toHaveLength(1);
    expect(accessories[0].offers).toEqual([
      { id: 'spray-a', kind: 'Spray', name: 'Nice Spray', image: 'st.png', views: [{ label: 'Spray', image: 'st.png' }], price: 2000 },
      // Riot sells a buddy level; it's named after its buddy, as the game does.
      { id: 'buddy-l1', kind: 'Gun buddy', name: "Jett's Windbreaker Buddy", image: 'bl.png', views: [{ label: 'Buddy', image: 'bl.png' }], price: 5500 },
      { id: 'title-a', kind: 'Player title', name: 'Clutch King', image: null, views: [], price: 1500 },
      // Not catalogued yet: named for its kind until valorant-api has it.
      { id: 'title-new', kind: 'Player title', name: 'Player title', image: null, views: [], price: 1500, pending: true },
    ]);
  });

  it('counts appearances by tier, cheapest first', async () => {
    const { tiers } = await getShopHistory(at(26));
    expect(tiers.map(t => [t.tier?.name, t.prices, t.count])).toEqual([['Select', [875], 2], ['Deluxe', [1275], 1], ['Premium', [1775], 3]]);
  });

  it('names logged bundles newest first, and one the catalogue lacks after its skins', async () => {
    await recordSnapshot(snapshot(at(24), [['Glitch Vandal', 875]], { bundle: 'bundle-new', bundleEndsAt: Date.UTC(2026, 9, 9) }));
    const { bundles } = await getShopHistory(at(26));
    expect(bundles.map(b => [b.name, b.art, b.first, b.last, b.price])).toEqual([
      ['Prime', null, '2026-09-24', '2026-09-24', 7100],
      ['bundle-b', 'bundle-b.png', '2026-09-23', '2026-09-23', 7100],
      ['bundle-a', 'bundle-a.png', '2026-09-20', '2026-09-22', 7100],
    ]);
  });
});
