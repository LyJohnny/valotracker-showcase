// What the daily cron pushes about the shop. Starred skins always ping; with the daily summary
// switched on, every reset pings, listing what reset: the daily offers (starred ones marked), and a
// new Accessories week, featured bundle or Night Market on the day it arrives. Something still on
// sale from an earlier day is never repeated. One push per shop, never two.
import { readJson, writeJson } from './storage';
import { lastNotified, markNotified, notify } from './push';
import { getWishlist } from './user';
import type { ShopView } from './view-types';

const PREFS_KEY = 'alert-prefs.json';
const HOUR = 3_600_000;

export interface AlertPrefs {
  /** A push after every reset with the whole shop, not just starred skins. */
  dailyShop: boolean;
}

/**
 * What was last pushed: the daily rotation (by when it ends, to the hour), and what the
 * longer-running parts of the shop were then, so only a change is announced. Accessories week and
 * Night Market by their end, to the hour; bundles by id and end. `for` is the fetch time of the
 * shop it was about, from before rotations were tracked.
 */
export interface AlertSent { for?: number; daily?: number; accessories?: number; nightMarket?: number; bundles?: string[] }

export async function getAlertPrefs(): Promise<AlertPrefs> {
  const stored = await readJson<Partial<AlertPrefs>>(PREFS_KEY);
  return { dailyShop: stored?.dailyShop === true };
}

export async function setAlertPrefs(patch: Partial<AlertPrefs>): Promise<AlertPrefs> {
  const next = { ...(await getAlertPrefs()), ...patch };
  await writeJson(PREFS_KEY, next);
  return next;
}

const vp = (n: number) => `${n.toLocaleString('en-US')} VP`;
const toHour = (t: number) => Math.round(t / HOUR) * HOUR;
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * The push for a shop (null when there's nothing to say), and what to record as seen. What's seen is
 * recorded whether or not anything was pushed, so switching the summary on mid-week doesn't call
 * that week new; and with nothing on record yet (the first run), nothing counts as new, since it
 * would only be what's already there.
 */
export function composeShopAlert(shop: ShopView, wishlist: string[], prefs: AlertPrefs, last: AlertSent | null):
  { push: { title: string; body: string } | null; seen: Omit<AlertSent, 'for' | 'daily'> } {
  const wished = new Set(wishlist);

  // A part missing from this shop (a hiccup) keeps what's on record rather than resetting it.
  const acc = shop.accessories?.offers.length ? shop.accessories : null;
  const nm = shop.nightMarket?.offers.length ? shop.nightMarket : null;
  const bundleKey = (b: ShopView['bundles'][number]) => `${b.id}@${toHour(b.endsAt)}`;
  const seen: Omit<AlertSent, 'for' | 'daily'> = {
    accessories: acc ? toHour(acc.endsAt) : last?.accessories,
    nightMarket: nm ? toHour(nm.endsAt) : last?.nightMarket,
    bundles: shop.bundles.length ? shop.bundles.map(bundleKey) : last?.bundles,
  };
  const newAccessories = acc && last?.accessories !== undefined && seen.accessories !== last.accessories;
  const newNightMarket = nm && last?.nightMarket !== undefined && seen.nightMarket !== last.nightMarket;
  const newBundles = last?.bundles ? shop.bundles.filter(b => !last.bundles!.includes(bundleKey(b))) : [];

  const daily = shop.daily.offers.filter(o => wished.has(o.skin.id));
  // A Night Market runs for days: a starred skin in it is news the day it opens, not every day after.
  const night = newNightMarket ? nm.offers.filter(o => wished.has(o.skin.id)) : [];
  const hits = daily.length + night.length;
  const hitsTitle = hits === 1 ? 'Wishlist skin in your shop' : `${hits} wishlist skins in your shop`;
  const nightLine = (o: (typeof night)[number]) => `Night Market: ${o.skin.name} — ${vp(o.price)}${o.discountPercent ? ` (-${o.discountPercent}%)` : ''}`;

  if (!prefs.dailyShop) {
    const push = hits ? { title: hitsTitle, body: [...daily.map(o => `${o.skin.name} — ${vp(o.price)}`), ...night.map(nightLine)].join('\n') } : null;
    return { push, seen };
  }

  const lines = shop.daily.offers.map(o => `${wished.has(o.skin.id) ? '★ ' : ''}${o.skin.name} — ${vp(o.price)}`);
  if (newNightMarket) lines.push(`Night Market is open until ${day(nm.endsAt)}`, ...night.map(nightLine));
  for (const b of newBundles) lines.push(`New bundle: ${b.name} — ${vp(b.price)}`);
  if (newAccessories) lines.push(`New accessories: ${acc.offers.map(a => a.name).join(', ')}`);
  return { push: { title: hits ? hitsTitle : "Today's shop", body: lines.join('\n') }, seen };
}

/**
 * Pushes about a shop once per daily rotation. Called by the cron at the reset and again later as a
 * fallback, and the shop can be refreshed in between: whichever sees a new rotation first sends it,
 * and a Riot shop that hasn't rotated yet is still yesterday's, so waits for the next run.
 */
export async function alertShop(shop: ShopView): Promise<string[] | null> {
  const last = await lastNotified();
  const daily = toHour(shop.daily.endsAt);
  if (last?.daily === daily || last?.for === shop.fetchedAt) return null;
  const [wishlist, prefs] = await Promise.all([getWishlist(), getAlertPrefs()]);
  const { push, seen } = composeShopAlert(shop, wishlist, prefs, last);
  // Marked first: a push that half-fails must not turn into a second one at the next run.
  await markNotified({ for: shop.fetchedAt, daily, ...seen });
  if (!push) return null;
  await notify(push.title, push.body);
  return push.body.split('\n');
}
