// Asset metadata from valorant-api.com, memoized in-process.
// Built from /v1/weapons so every skin carries its weapon and category for the Collection tab.
import type { CollectionData, CollectionItem, SkinView, TierView, WeaponInfo } from './view-types';

const TTL = 12 * 3600_000;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();

function api<T>(path: string): Promise<T> {
  const hit = memo.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.value as Promise<T>;
  const value = fetch(`https://valorant-api.com${path}`).then(async r => {
    if (!r.ok) throw new Error(`valorant-api ${path}: HTTP ${r.status}`);
    return (await r.json()).data as T;
  });
  memo.set(path, { at: Date.now(), value });
  value.catch(() => memo.delete(path));
  return value;
}

interface ApiSkin {
  uuid: string;
  displayName: string;
  themeUuid: string | null;
  contentTierUuid: string | null;
  displayIcon: string | null;
  wallpaper: string | null;
  chromas: { displayName: string; displayIcon: string | null; fullRender: string | null; swatch: string | null; streamedVideo: string | null }[];
  levels: { uuid: string; displayName: string; levelItem: string | null; displayIcon: string | null; streamedVideo: string | null }[];
}
interface ApiWeapon {
  uuid: string;
  displayName: string;
  category: string;
  displayIcon: string | null;
  shopData: { cost: number } | null;
  skins: ApiSkin[];
}

// Categories and their order on the in-game collection screen; weapons inside a
// category are ordered by buy-menu price, which is how the game lists them.
const CATEGORY: Record<string, { label: string; order: number }> = {
  Sidearm: { label: 'Sidearms', order: 1 },
  SMG: { label: 'SMGs', order: 2 },
  Shotgun: { label: 'Shotguns', order: 3 },
  Rifle: { label: 'Rifles', order: 4 },
  Sniper: { label: 'Sniper Rifles', order: 5 },
  Heavy: { label: 'Machine Guns', order: 6 },
  Melee: { label: 'Melee', order: 7 },
};
interface ApiTier { uuid: string; devName: string; highlightColor: string; displayIcon: string; rank: number }
interface ApiCurrency { uuid: string; displayIcon: string }
interface ApiTheme { uuid: string; displayName: string }

/** A skin as listed under a bundle in the archive. */
export interface ThemeSkin { id: string; name: string; image: string | null; tierColor: string | null }
interface Named { displayName: string; displayIcon?: string | null }

const ITEM_TYPE = {
  skin: 'e7c63390-eda7-46e0-bb7a-a6abdacd2433',
  buddy: 'dd3bf334-87f3-40bd-b043-682a57a8dc3a',
  spray: 'd5f120f8-ff8c-4aac-92ea-f2b5acbe9475',
  card: '3f296c07-64c3-494c-923b-fe692a4fa1bd',
  title: 'de7caa6b-adf7-4588-bbd1-143831e786c6',
  flex: '03a572de-4234-31ed-d344-ababa488f981',
};

export interface Catalog {
  /** A skin by level (or skin) id. For one valorant-api doesn't list yet, a stand-in marked `pending`. */
  skin(levelId: string, knownName?: string): SkinView;
  /** The weapon a skin name ends with ("Champions 2026 Vandal" → Vandal); knives match none. */
  weaponOf(skinName: string): { name: string; icon: string | null } | null;
  skinByUuid(uuid: string): SkinView | null;
  /** Maps owned skin-level UUIDs to their parent skin UUIDs. */
  skinsForLevels(levelIds: string[]): string[];
  collection(): CollectionData;
  /** Every skin theme with its purchasable skins. Several themes can share one name (Reaver has three). */
  themes(): { name: string; skins: ThemeSkin[] }[];
  currencyIcon(id: string): string | null;
}

let indexMemo: { at: number; value: Promise<Catalog> } | null = null;

export function getCatalog(): Promise<Catalog> {
  if (indexMemo && Date.now() - indexMemo.at < TTL) return indexMemo.value;
  const value = buildCatalog();
  indexMemo = { at: Date.now(), value };
  value.catch(() => (indexMemo = null));
  return value;
}

const clean = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();
const categoryName = (c: string) => c?.split('::').pop() ?? 'Other';

async function buildCatalog(): Promise<Catalog> {
  const [weapons, tiers, currencies, themes] = await Promise.all([
    api<ApiWeapon[]>('/v1/weapons'),
    api<ApiTier[]>('/v1/contenttiers'),
    api<ApiCurrency[]>('/v1/currencies'),
    // Only the bundle archive uses themes; the shop must not go down with this endpoint.
    api<ApiTheme[]>('/v1/themes').catch(() => [] as ApiTheme[]),
  ]);
  const tierById = new Map(tiers.map(t => [t.uuid, { name: t.devName, color: `#${t.highlightColor.slice(0, 6)}`, icon: t.displayIcon, rank: t.rank } as TierView & { rank: number }]));
  const iconById = new Map(currencies.map(c => [c.uuid, c.displayIcon]));

  const byLevel = new Map<string, ApiSkin>();
  const byUuid = new Map<string, ApiSkin>();
  const weaponOf = new Map<string, ApiWeapon>();
  for (const w of weapons) {
    for (const s of w.skins) {
      byUuid.set(s.uuid, s);
      weaponOf.set(s.uuid, w);
      for (const l of s.levels) byLevel.set(l.uuid, s);
    }
  }

  const views = new Map<string, SkinView>();
  const toView = (s: ApiSkin): SkinView => {
    let view = views.get(s.uuid);
    if (!view) {
      view = {
        id: s.uuid,
        name: s.displayName,
        image: s.chromas[0]?.fullRender ?? s.displayIcon ?? s.levels[0]?.displayIcon ?? null,
        wallpaper: s.wallpaper,
        tier: (s.contentTierUuid && tierById.get(s.contentTierUuid)) || null,
        chromas: s.chromas.map(c => ({ name: clean(c.displayName), swatch: c.swatch, image: c.fullRender ?? c.displayIcon, video: c.streamedVideo })),
        levels: s.levels.map(l => ({
          name: clean(l.displayName),
          label: l.levelItem?.split('::').pop()?.replace(/([a-z])([A-Z])/g, '$1 $2') ?? null,
          video: l.streamedVideo,
        })),
      };
      views.set(s.uuid, view);
    }
    return view;
  };

  let collectionMemo: CollectionData | null = null;

  const catalog: Catalog = {
    currencyIcon: id => iconById.get(id) ?? null,
    skinByUuid: uuid => {
      const s = byUuid.get(uuid);
      return s ? toView(s) : null;
    },
    skinsForLevels: levelIds => {
      const out = new Set<string>();
      for (const id of levelIds) {
        const s = byLevel.get(id);
        if (s) out.add(s.uuid);
        else if (byUuid.has(id)) out.add(id);
      }
      return [...out];
    },
    skin(levelId, knownName) {
      const s = byLevel.get(levelId) ?? byUuid.get(levelId);
      if (s) return toView(s);
      // New skins arrive before valorant-api catalogues them. The weapon's own silhouette stands in
      // for the art; a name that matches no gun is a melee skin.
      const weapon = knownName ? catalog.weaponOf(knownName) : null;
      const melee = weapons.find(w => w.displayName === 'Melee');
      return {
        id: levelId, name: knownName ?? 'New skin', image: knownName ? weapon?.icon ?? melee?.displayIcon ?? null : null,
        wallpaper: null, tier: null, chromas: [], levels: [], pending: true,
      };
    },
    weaponOf(skinName) {
      const name = skinName.trim().toLowerCase();
      const w = weapons.filter(x => x.displayName !== 'Melee' && name.endsWith(` ${x.displayName.toLowerCase()}`)).sort((a, b) => b.displayName.length - a.displayName.length)[0];
      return w ? { name: w.displayName, icon: w.displayIcon } : null;
    },
    themes() {
      const byTheme = new Map<string, ThemeSkin[]>();
      for (const item of catalog.collection().items) {
        const themeId = byUuid.get(item.id)?.themeUuid;
        if (!themeId) continue;
        const skin = { id: item.id, name: item.name, image: item.image, tierColor: item.tier?.color ?? null };
        const list = byTheme.get(themeId);
        if (list) list.push(skin);
        else byTheme.set(themeId, [skin]);
      }
      return themes.flatMap(t => (byTheme.has(t.uuid) ? [{ name: t.displayName, skins: byTheme.get(t.uuid)! }] : []));
    },
    collection() {
      if (collectionMemo) return collectionMemo;
      const items: CollectionItem[] = [];
      for (const [uuid, s] of byUuid) {
        const w = weaponOf.get(uuid)!;
        // Default weapon skins ("Standard Vandal") aren't purchasable; skip them.
        if (!s.contentTierUuid && s.displayName.startsWith('Standard')) continue;
        const tier = s.contentTierUuid ? tierById.get(s.contentTierUuid) : null;
        items.push({
          id: uuid,
          name: s.displayName,
          weaponId: w.uuid,
          weapon: w.displayName,
          category: w.displayName === 'Melee' ? 'Melee' : categoryName(w.category),
          tier: tier ? { name: tier.name, color: tier.color, icon: tier.icon } : null,
          rank: tier?.rank ?? 0,
          // The level icon first: it's the same picture, but for a few skins (Prime Guardian,
          // Luxe Knife…) valorant-api serves a placeholder "✕" as the skin's own icon.
          image: s.levels[0]?.displayIcon ?? s.displayIcon ?? s.chromas[0]?.fullRender ?? null,
          variants: s.chromas.length,
          hasVideo: s.levels.some(l => l.streamedVideo) || s.chromas.some(c => c.streamedVideo),
        });
      }
      items.sort((a, b) => b.rank - a.rank || a.weapon.localeCompare(b.weapon) || a.name.localeCompare(b.name));

      // Weapons in in-game collection order: category order, then buy-menu price.
      const ordered: WeaponInfo[] = weapons
        .map(w => {
          const category = w.displayName === 'Melee' ? 'Melee' : categoryName(w.category);
          const meta = CATEGORY[category] ?? { label: category, order: 99 };
          return {
            id: w.uuid,
            name: w.displayName,
            category,
            categoryLabel: meta.label,
            categoryOrder: meta.order,
            image: w.displayIcon,
            cost: w.shopData?.cost ?? 0,
          };
        })
        .sort((a, b) => a.categoryOrder - b.categoryOrder || a.cost - b.cost || a.name.localeCompare(b.name))
        // Price was only for ordering; it doesn't ship to the client.
        .map(({ cost: _cost, ...w }) => w);

      collectionMemo = { items, weapons: ordered };
      return collectionMemo;
    },
  };
  return catalog;
}

/** A bundle's name and art, or nulls while valorant-api hasn't catalogued it (it lags new releases). */
export async function getBundleMeta(id: string): Promise<{ name: string | null; art: string | null }> {
  try {
    const b = await api<{ displayName: string; displayIcon: string | null }>(`/v1/bundles/${id}`);
    return { name: b.displayName, art: b.displayIcon };
  } catch {
    return { name: null, art: null };
  }
}

/* ---------- Riot's own names, for content valorant-api hasn't caught up with ---------- */

const CONTENT_TTL = 12 * 3600_000;
// A failed read is retried after this, not on every request.
const CONTENT_RETRY = 10 * 60_000;
let contentMemo: { at: number; ttl: number; value: Promise<Map<string, string>> } | null = null;

interface ContentItem { id?: string; name?: string }

/**
 * Names for every item in the game straight from Riot's content list, via Henrik's API. It has
 * no pictures, but it knows a new skin, card, spray or buddy on the day it ships. Empty without
 * HENRIK_API_KEY or when unreachable — callers fall back to describing the kind of item.
 */
export function riotNames(): Promise<Map<string, string>> {
  const key = process.env.HENRIK_API_KEY;
  if (!key) return Promise.resolve(new Map());
  if (contentMemo && Date.now() - contentMemo.at < contentMemo.ttl) return contentMemo.value;

  const value = fetch('https://api.henrikdev.xyz/valorant/v1/content?locale=en-US', { headers: { Authorization: key }, signal: AbortSignal.timeout(10_000) })
    .then(async res => {
      if (!res.ok) throw new Error(`content: HTTP ${res.status}`);
      const body = (await res.json()) as { data?: Record<string, unknown> };
      const names = new Map<string, string>();
      for (const list of ['skinLevels', 'skins', 'playerCards', 'sprays', 'sprayLevels', 'charmLevels', 'charms', 'playerTitles']) {
        const items = body?.data?.[list];
        for (const item of Array.isArray(items) ? (items as ContentItem[]) : []) {
          // Riot names a skin's first level "… Level 1"; the store means the skin.
          if (typeof item?.id === 'string' && typeof item.name === 'string' && item.name.trim()) {
            names.set(item.id.toLowerCase(), clean(item.name).replace(/\s+Level\s+1$/i, ''));
          }
        }
      }
      return names;
    });
  contentMemo = { at: Date.now(), ttl: CONTENT_TTL, value };
  value.catch(() => {
    if (contentMemo?.value === value) contentMemo = { at: Date.now(), ttl: CONTENT_RETRY, value: Promise.resolve(new Map()) };
  });
  return value.catch(() => new Map<string, string>());
}

const KIND: Record<string, string> = {
  [ITEM_TYPE.skin]: 'New skin',
  [ITEM_TYPE.buddy]: 'Gun buddy',
  [ITEM_TYPE.spray]: 'Spray',
  [ITEM_TYPE.card]: 'Player card',
  [ITEM_TYPE.title]: 'Player title',
  [ITEM_TYPE.flex]: 'Flex',
};

/** What kind of item a Riot item type is ("Spray", "Gun buddy"…), for labels. */
export const itemKind = (typeId: string): string => (typeId === ITEM_TYPE.skin ? 'Skin' : KIND[typeId] ?? 'Item');

/**
 * What a new bundle is called, from the skins inside it: "Champions 2026 Vandal" and
 * "Champions 2026 Karambit" make "Champions 2026". Null when there's nothing to go on.
 */
export function bundleNameFrom(catalog: Catalog, skinNames: string[]): string | null {
  const collections = skinNames
    .map(n => n.trim())
    .filter(Boolean)
    .map(n => {
      const weapon = catalog.weaponOf(n);
      // A melee skin's last word is the knife's own name.
      return weapon ? n.slice(0, -weapon.name.length).trim() : n.split(/\s+/).slice(0, -1).join(' ');
    })
    .filter(Boolean);
  if (collections.length === 0) return null;
  const count = new Map<string, number>();
  for (const c of collections) count.set(c, (count.get(c) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
}

/** A picture of an item worth showing large: a card's banner, a spray's animation. */
export interface ItemView { label: string; image: string }
const views = (...list: [string, string | null | undefined][]): ItemView[] =>
  list.flatMap(([label, image]) => (image ? [{ label, image }] : []));

/** Resolves a bundle item (skin, buddy, spray, card, title, flex) to a name and image. */
export async function resolveItem(catalog: Catalog, typeId: string, id: string): Promise<{ name: string; image: string | null; views?: ItemView[]; skin?: SkinView; pending?: boolean }> {
  if (typeId === ITEM_TYPE.skin) {
    const known = catalog.skin(id);
    if (!known.pending) return { name: known.name, image: known.image, skin: known };
    const skin = catalog.skin(id, (await riotNames()).get(id.toLowerCase()));
    // No sheet to open for it yet: it has no chromas, levels or video.
    return { name: skin.name, image: skin.image, pending: true };
  }
  try {
    switch (typeId) {
      case ITEM_TYPE.buddy: {
        // Riot sells a buddy level, whose own name is internal ("JettWindbreaker"): the buddy's is
        // the one the game shows ("Jett's Windbreaker Buddy").
        const buddies = await api<(Named & { levels: (Named & { uuid: string })[] })[]>('/v1/buddies').catch(() => []);
        for (const b of buddies) {
          const level = b.levels?.find(l => l.uuid.toLowerCase() === id.toLowerCase());
          if (!level) continue;
          const image = level.displayIcon ?? b.displayIcon ?? null;
          return { name: b.displayName, image, views: views(['Buddy', image]) };
        }
        const b = await api<Named>(`/v1/buddies/levels/${id}`);
        return { name: b.displayName, image: b.displayIcon ?? null, views: views(['Buddy', b.displayIcon]) };
      }
      case ITEM_TYPE.spray: {
        const s = await api<Named & { fullTransparentIcon: string | null; animationGif: string | null }>(`/v1/sprays/${id}`);
        const image = s.fullTransparentIcon ?? s.displayIcon ?? null;
        return { name: s.displayName, image, views: views(['Animated', s.animationGif], ['Spray', image]) };
      }
      case ITEM_TYPE.card: {
        const c = await api<Named & { largeArt: string | null; wideArt: string | null; smallArt: string | null }>(`/v1/playercards/${id}`);
        return { name: c.displayName, image: c.largeArt ?? c.displayIcon ?? null, views: views(['Card', c.largeArt], ['Banner', c.wideArt], ['Icon', c.smallArt]) };
      }
      case ITEM_TYPE.title: {
        const t = await api<{ titleText: string | null; displayName: string }>(`/v1/playertitles/${id}`);
        return { name: t.titleText ?? t.displayName, image: null };
      }
      case ITEM_TYPE.flex: {
        const f = await api<Named>(`/v1/flex/${id}`);
        return { name: f.displayName, image: f.displayIcon ?? null, views: views(['Flex', f.displayIcon]) };
      }
    }
  } catch {
    // Not catalogued yet: fall through to Riot's name for it.
  }
  return { name: (await riotNames()).get(id.toLowerCase()) ?? KIND[typeId] ?? 'Item', image: null, pending: true };
}
