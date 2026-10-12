// Every day's shop on record: how often each skin came up, and when Night Markets and bundles ran.
// Served from one stored aggregate; only its first ever build reads the daily snapshots.
import { getShopHistory } from '@/lib/shop-history';

export const maxDuration = 60;

export async function GET() {
  try {
    return Response.json(await getShopHistory());
  } catch (e) {
    console.error('[shop-history]', e);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
