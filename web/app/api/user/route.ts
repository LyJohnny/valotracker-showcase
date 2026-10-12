// Wishlist, owned skins and account info. POST toggles one star.
import { getOwned, getWishlist, toggleWishlist } from '@/lib/user';
import { pushEnabled } from '@/lib/push';
import { readJson } from '@/lib/storage';

export interface AccountInfo {
  gameName?: string;
  tagLine?: string;
  region: string | null;
  shard?: string;
  linkedAt?: string;
  lastRefresh?: string | null;
}

export async function GET() {
  const [wishlist, owned, pushAvailable, account] = await Promise.all([
    getWishlist(),
    getOwned(),
    pushEnabled(),
    readJson<AccountInfo>('account.json'),
  ]);
  return Response.json({ wishlist, owned, pushAvailable, account });
}

export async function POST(req: Request) {
  const { skinId } = (await req.json()) as { skinId?: string };
  if (!skinId) return Response.json({ error: 'skinId required' }, { status: 400 });
  const { wishlist, starred } = await toggleWishlist(skinId);
  return Response.json({ wishlist, starred });
}
