import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);
vi.mock('./push', async importOriginal => ({ ...(await importOriginal<typeof import('./push')>()), notify: vi.fn(async () => 1) }));

import { resetWorld, world } from './test-riot';
import { notify } from './push';
import { alertShop, composeShopAlert } from './shop-alert';
import type { AccessoryView, OfferView, ShopView } from './view-types';

const HOUR = 3_600_000;
const WEEK_END = Date.UTC(2026, 9, 7);
const offer = (id: string, price: number, extra: Partial<OfferView> = {}): OfferView => ({
  skin: { id, name: id, image: null, wallpaper: null, tier: null, chromas: [], levels: [] },
  price,
  ...extra,
});
const accessory = (name: string): AccessoryView => ({ id: name, kind: 'Spray', name, image: null, views: [], price: 4000 });

function shop(extra: Partial<ShopView> = {}): ShopView {
  return {
    fetchedAt: Date.UTC(2026, 8, 30, 0, 5),
    problem: null,
    daily: { offers: [offer('Prime Vandal', 1775), offer('Ion Phantom', 1775), offer('Oni Guardian', 1275), offer('Glitch Ares', 875)], endsAt: Date.UTC(2026, 9, 1) },
    bundles: [],
    nightMarket: null,
    // Riot's countdown lands a few seconds off the hour.
    accessories: { offers: [accessory('Perch Spray'), accessory('Mic Drop Buddy')], endsAt: WEEK_END + 4_000 },
    wallet: null,
    icons: { vp: null, rad: null, kc: null },
    ...extra,
  };
}

const DAY = 24 * HOUR;
const NM_END = Date.UTC(2026, 9, 10);
const nightMarket = { offers: [offer('Reaver Vandal', 1243, { discountPercent: 30 }), offer('Spectrum Phantom', 1600, { discountPercent: 10 })], endsAt: NM_END + 3_000 };
const bundle = (id: string, name: string) => ({ id, name, art: null, price: 7100, basePrice: 8875, endsAt: Date.UTC(2026, 9, 4) + 2_000, items: [] });
/** What a run the day before recorded: this same shop's longer-running parts. */
const yesterday = { for: 1, accessories: WEEK_END, nightMarket: NM_END, bundles: [`prime@${Date.UTC(2026, 9, 4)}`] };

describe('with the daily summary off', () => {
  const prefs = { dailyShop: false };

  it('stays quiet unless a starred skin is in the shop', () => {
    expect(composeShopAlert(shop(), ['Reaver Vandal'], prefs, yesterday).push).toBeNull();
  });

  it('pings with just the starred skins, from a Night Market only the day it opens', () => {
    const opening = composeShopAlert(shop({ nightMarket }), ['Oni Guardian', 'Reaver Vandal'], prefs, { ...yesterday, nightMarket: undefined, for: 1 });
    // No Night Market on record at all is the first run, not an opening: nothing to compare with.
    expect(opening.push?.body).toBe('Oni Guardian — 1,275 VP');
    const opened = composeShopAlert(shop({ nightMarket }), ['Oni Guardian', 'Reaver Vandal'], prefs, { ...yesterday, nightMarket: NM_END - 30 * DAY });
    expect(opened.push).toEqual({
      title: '2 wishlist skins in your shop',
      body: 'Oni Guardian — 1,275 VP\nNight Market: Reaver Vandal — 1,243 VP (-30%)',
    });
    const dayTwo = composeShopAlert(shop({ nightMarket }), ['Reaver Vandal'], prefs, { ...yesterday, nightMarket: opened.seen.nightMarket });
    expect(dayTwo.push).toBeNull();
  });

  it('still records what it saw, so switching the summary on later does not call any of it new', () => {
    expect(composeShopAlert(shop({ nightMarket, bundles: [bundle('prime', 'Prime')] }), [], prefs, null).seen).toEqual({ accessories: WEEK_END, nightMarket: NM_END, bundles: [`prime@${Date.UTC(2026, 9, 4)}`] });
  });
});

describe('with the daily summary on', () => {
  const prefs = { dailyShop: true };

  it('lists the whole daily shop, starring wishlist skins', () => {
    const { push } = composeShopAlert(shop(), ['Ion Phantom'], prefs, yesterday);
    expect(push).toEqual({
      title: 'Wishlist skin in your shop',
      body: 'Prime Vandal — 1,775 VP\n★ Ion Phantom — 1,775 VP\nOni Guardian — 1,275 VP\nGlitch Ares — 875 VP',
    });
  });

  it("titles it Today's shop when nothing starred is there", () => {
    expect(composeShopAlert(shop(), [], prefs, yesterday).push?.title).toBe("Today's shop");
  });

  it('does not repeat a Night Market, bundle or Accessories week still running from an earlier day', () => {
    const { push } = composeShopAlert(shop({ nightMarket, bundles: [bundle('prime', 'Prime')] }), ['Reaver Vandal'], prefs, yesterday);
    expect(push?.body.split('\n')).toHaveLength(4);
  });

  it('adds whatever else reset: a Night Market opening, a new bundle, a new Accessories week', () => {
    const before = { for: 1, accessories: WEEK_END - 7 * DAY, nightMarket: NM_END - 60 * DAY, bundles: [`prime@${Date.UTC(2026, 9, 4)}`] };
    const { push, seen } = composeShopAlert(shop({ nightMarket, bundles: [bundle('prime', 'Prime'), bundle('reaver', 'Reaver')] }), ['Reaver Vandal'], prefs, before);
    expect(push?.body.split('\n').slice(4)).toEqual([
      'Night Market is open until Oct 10',
      'Night Market: Reaver Vandal — 1,243 VP (-30%)',
      'New bundle: Reaver — 7,100 VP',
      'New accessories: Perch Spray, Mic Drop Buddy',
    ]);
    expect(seen).toEqual({ accessories: WEEK_END, nightMarket: NM_END, bundles: [`prime@${Date.UTC(2026, 9, 4)}`, `reaver@${Date.UTC(2026, 9, 4)}`] });
  });

  it('calls nothing new the first time, with nothing on record', () => {
    const { push } = composeShopAlert(shop({ nightMarket, bundles: [bundle('prime', 'Prime')] }), [], prefs, null);
    expect(push?.body.split('\n')).toHaveLength(4);
  });

  it('keeps what is on record when a part of the shop is missing, so its return is not news', () => {
    const { seen } = composeShopAlert(shop({ accessories: null }), [], prefs, yesterday);
    expect(seen).toEqual({ accessories: WEEK_END, nightMarket: NM_END, bundles: yesterday.bundles });
  });
});

describe('sending once per daily rotation', () => {
  beforeEach(() => {
    resetWorld();
    vi.mocked(notify).mockClear();
    world.files.set('alert-prefs.json', { dailyShop: true });
  });

  it('pushes the first time it sees a rotation, and not again for a refetch of the same one', async () => {
    expect(await alertShop(shop())).toHaveLength(4);
    // The app refreshed the shop in between: a new fetch time, the same rotation.
    expect(await alertShop(shop({ fetchedAt: Date.UTC(2026, 8, 30, 0, 20) }))).toBeNull();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(world.files.get('push-sent.json')).toMatchObject({ daily: Date.UTC(2026, 9, 1), accessories: WEEK_END });
  });

  it('waits when Riot has not rotated yet, then pushes the new shop at the next run', async () => {
    await alertShop(shop());
    // 00:01 the next day, but Riot still serves the shop ending at that midnight: nothing new.
    const stale = shop({ fetchedAt: Date.UTC(2026, 9, 1, 0, 1) });
    expect(await alertShop(stale)).toBeNull();
    const rotated = shop({ fetchedAt: Date.UTC(2026, 9, 1, 0, 10), daily: { offers: [offer('Reaver Vandal', 1775)], endsAt: Date.UTC(2026, 9, 2) + 5_000 } });
    expect(await alertShop(rotated)).toEqual(['Reaver Vandal — 1,775 VP']);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('does not repeat the shop already pushed under the old record, which only had its fetch time', async () => {
    world.files.set('push-sent.json', { for: shop().fetchedAt });
    expect(await alertShop(shop())).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });
});
