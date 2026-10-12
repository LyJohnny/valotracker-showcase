// Daily Vercel cron (see vercel.json). Vercel's free plan runs it anywhere in its hour, so the push
// at reset comes from /api/cron/shop (Supabase pg_cron, on the minute); this is its fallback.
// Refreshes the shop after reset, which also rolls the
// Riot cookies forward so the session doesn't expire while the app isn't being opened,
// then pings about the new shop (starred skins, or the whole shop with the daily summary on), and deepens the stored match history.
import { getShop } from '@/lib/shop';
import { bearerMatches } from '@/lib/auth';
import { alertShop } from '@/lib/shop-alert';
import { archiveIsStale, refreshArchive } from '@/lib/bundles';
import { importHistory, syncStats } from '@/lib/stats';
import { alertIfSessionExpired } from '@/lib/relink-alert';

export const maxDuration = 120;
// Match details come one at a time (~0.5s each); this leaves room for the weekly wiki crawl.
const STATS_BATCH = 25;

export async function GET(req: Request) {
  if (!bearerMatches(req, process.env.CRON_SECRET)) return new Response('Unauthorized', { status: 401 });
  try {
    const shop = await getShop();
    const alerted = await alertShop(shop);
    const relinkAlert = await alertIfSessionExpired(shop.problem?.relinkNeeded === true).catch(() => false);

    // Keeps the match history growing on days the Stats tab isn't opened.
    const stats = await syncStats(STATS_BATCH)
      .then(r => `+${r.added}, ${r.stored} stored${r.caughtUp ? '' : ', more to fetch'}`)
      .catch(e => `failed: ${e instanceof Error ? e.message : String(e)}`);

    // Works through older history a stretch a day, so a long history fills in without the app open.
    const history = await importHistory(35_000)
      .then(r => `+${r.added}, ${r.imported}${r.total !== null ? ` of ${r.total}` : ''}${r.done ? ', done' : ''}${r.rateLimited ? ', rate-limited' : ''}`)
      .catch(e => `failed: ${e instanceof Error ? e.message : String(e)}`);

    // The wiki crawl is slow but only matters once a patch, so it rides the daily job.
    let bundles = 'fresh';
    if (await archiveIsStale()) {
      bundles = await refreshArchive()
        .then(a => `rebuilt ${a.records.length}`)
        .catch(e => `failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    return Response.json({ ok: !shop.problem, fetchedAt: shop.fetchedAt, alerted, relinkAlert, stats, history, bundles, problem: shop.problem });
  } catch (e) {
    console.error('[cron]', e);
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
