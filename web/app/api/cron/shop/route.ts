// The push at the daily reset. Vercel's free plan runs its cron anywhere in the hour, so Supabase's
// pg_cron calls this on the minute instead (see supabase/cron.sql): just the shop refresh and its
// push, none of the slow work /api/cron does. Safe to call any number of times; one push per rotation.
// Auth: CRON_SECRET, or the token pg_cron keeps in Supabase Vault, of which only a hash is stored here.
import { getShop } from '@/lib/shop';
import { bearerMatches, safeEqual } from '@/lib/auth';
import { readJson } from '@/lib/storage';
import { alertShop } from '@/lib/shop-alert';
import { alertIfSessionExpired } from '@/lib/relink-alert';

export const maxDuration = 60;

async function authorized(req: Request) {
  if (bearerMatches(req, process.env.CRON_SECRET)) return true;
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const stored = await readJson<{ sha256: string }>('cron-token.json').catch(() => null);
  if (!token || !stored?.sha256) return false;
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), b => b.toString(16).padStart(2, '0')).join('');
  return safeEqual(hash, stored.sha256);
}

export async function GET(req: Request) {
  if (!(await authorized(req))) return new Response('Unauthorized', { status: 401 });
  try {
    const shop = await getShop();
    const alerted = await alertShop(shop);
    const relinkAlert = await alertIfSessionExpired(shop.problem?.relinkNeeded === true).catch(() => false);
    return Response.json({ ok: !shop.problem, fetchedAt: shop.fetchedAt, alerted, relinkAlert, problem: shop.problem });
  } catch (e) {
    console.error('[cron/shop]', e);
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
