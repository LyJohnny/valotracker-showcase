// View model sent to the client by /api/shop. No server imports here.

export interface TierView {
  name: string;
  color: string;
  icon: string;
}

export interface SkinView {
  id: string;
  name: string;
  image: string | null;
  wallpaper: string | null;
  tier: TierView | null;
  chromas: { name: string; swatch: string | null; image: string | null; video: string | null }[];
  levels: { name: string; label: string | null; video: string | null }[];
  /** Released after valorant-api last updated: named from Riot's own list, no art yet. */
  pending?: boolean;
}

/** One row in the Collection tab. Kept small — the list is ~1,400 entries. */
export interface CollectionItem {
  id: string;
  name: string;
  weaponId: string;
  weapon: string;
  category: string;
  tier: TierView | null;
  rank: number;
  image: string | null;
  variants: number;
  hasVideo: boolean;
}

/** A weapon in the in-game collection order (Sidearms → SMGs → … → Melee). */
export interface WeaponInfo {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  categoryOrder: number;
  image: string | null;
}

export interface CollectionData {
  items: CollectionItem[];
  weapons: WeaponInfo[];
}

export interface OfferView {
  skin: SkinView;
  price: number;
  basePrice?: number;
  discountPercent?: number;
}

export interface BundleItemView {
  name: string;
  image: string | null;
  price: number;
  basePrice: number;
  skin?: SkinView;
  /** Newer than the art catalogue: the name is Riot's (or just the kind of item) and there is no picture. */
  pending?: boolean;
}

export interface BundleView {
  id: string;
  name: string;
  art: string | null;
  price: number;
  basePrice: number;
  endsAt: number;
  items: BundleItemView[];
}

/** An item in the Accessories tab, bought with Kingdom Credits. */
export interface AccessoryView {
  id: string;
  /** "Spray", "Gun buddy", "Player card", "Player title"… */
  kind: string;
  name: string;
  image: string | null;
  /** Larger pictures for the enlarged view: a card's banner, a spray's animation. */
  views: { label: string; image: string }[];
  price: number;
  /** Riot sells some items in multiples (buddies come two at a time). */
  quantity?: number;
  pending?: boolean;
}

export interface ShopView {
  fetchedAt: number;
  problem: { message: string; relinkNeeded: boolean } | null;
  daily: { offers: OfferView[]; endsAt: number };
  bundles: BundleView[];
  nightMarket: { offers: OfferView[]; endsAt: number } | null;
  accessories: { offers: AccessoryView[]; endsAt: number } | null;
  wallet: { vp: number; rad: number; kc: number } | null;
  icons: { vp: string | null; rad: string | null; kc: string | null };
}

/** A skin in the shop history: just enough to list it; the sheet loads the rest from /api/skin. */
export interface HistorySkin {
  id: string;
  name: string;
  image: string | null;
  tier: TierView | null;
  owned: boolean;
  pending?: boolean;
}

/** The daily shop over every day on record, sent by /api/shop/history. Dates are UTC YYYY-MM-DD. */
export interface ShopHistoryView {
  /** Daily rotations recorded — the size of the sample everything else is counted from. */
  days: number;
  from: string | null;
  to: string | null;
  skins: (HistorySkin & { price: number | null; count: number; first: string; last: string })[];
  tiers: { tier: TierView | null; prices: number[]; count: number }[];
  /** `count`/`last` are the daily shop's; `nightMarket` is the last day it was in a Night Market. */
  wishlist: (HistorySkin & { count: number; last: string | null; daysAgo: number | null; nightMarket: string | null })[];
  nightMarkets: { first: string; last: string; endsAt: number; offers: (HistorySkin & { price: number | null; basePrice: number | null; discountPercent: number | null })[] }[];
  bundles: { name: string; art: string | null; first: string; last: string; endsAt: number; price: number | null }[];
  /** Weekly Accessories tab rotations, newest first; prices are Kingdom Credits. */
  accessories: { first: string; last: string; endsAt: number; offers: (Omit<AccessoryView, 'price' | 'quantity'> & { price: number | null })[] }[];
}
