// Per-account state: the wishlist, and which skins the account owns.
import { readJson, writeJson } from './storage';

export const WISHLIST_KEY = 'wishlist.json';
export const OWNED_KEY = 'owned.json';

export async function getWishlist(): Promise<string[]> {
  return (await readJson<string[]>(WISHLIST_KEY)) ?? [];
}

export async function toggleWishlist(skinId: string): Promise<{ wishlist: string[]; starred: boolean }> {
  const list = await getWishlist();
  const i = list.indexOf(skinId);
  if (i >= 0) list.splice(i, 1);
  else list.push(skinId);
  await writeJson(WISHLIST_KEY, list);
  return { wishlist: list, starred: i < 0 };
}

/** Owned skin UUIDs, refreshed with the shop. */
export async function getOwned(): Promise<string[]> {
  return (await readJson<string[]>(OWNED_KEY)) ?? [];
}

export async function setOwned(skinIds: string[]) {
  await writeJson(OWNED_KEY, skinIds);
}
