// Every skin plus the weapon list, in in-game collection order.
// Changes only when Riot ships new skins, so the client caches it.
import { getCatalog } from '@/lib/catalog';

export async function GET() {
  const catalog = await getCatalog();
  return Response.json(catalog.collection(), {
    headers: { 'Cache-Control': 'private, max-age=3600' },
  });
}
