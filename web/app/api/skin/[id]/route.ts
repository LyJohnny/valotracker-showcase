// Full detail (chromas, levels, preview videos) for one skin, for the Collection tab's sheet.
import { getCatalog } from '@/lib/catalog';

export async function GET(_req: Request, ctx: RouteContext<'/api/skin/[id]'>) {
  const catalog = await getCatalog();
  const skin = catalog.skinByUuid((await ctx.params).id);
  if (!skin) return Response.json({ error: 'Unknown skin' }, { status: 404 });
  return Response.json(skin, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
