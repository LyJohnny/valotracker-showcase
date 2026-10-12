// Receives a fresh Riot cookie jar from `npm run link` on the PC (authorized by the app passphrase).
import { bearerMatches } from '@/lib/auth';
import { clientKey, lockedFor, recordAttempt } from '@/lib/throttle';
import { writeSecret } from '@/lib/storage';
import { getShop } from '@/lib/shop';
import type { Cookie } from '@/lib/riot';

export async function POST(req: Request) {
  // The bearer token is the passphrase, so this endpoint is as guessable as the login form.
  const who = clientKey(req);
  const wait = await lockedFor(who);
  if (wait) return Response.json({ error: `Too many wrong passphrases — try again in ${Math.ceil(wait / 60)} min` }, { status: 429 });
  const ok = bearerMatches(req, process.env.APP_PASSPHRASE);
  await recordAttempt(who, ok);
  if (!ok) return new Response('Unauthorized', { status: 401 });
  const { cookies } = (await req.json()) as { cookies?: Cookie[] };
  if (!Array.isArray(cookies) || !cookies.some(c => c.name === 'ssid')) {
    return Response.json({ error: 'Expected a cookie jar containing ssid' }, { status: 400 });
  }
  await writeSecret('session.json', { linkedAt: new Date().toISOString(), lastRefresh: null, cookies });
  try {
    const shop = await getShop({ force: true });
    return Response.json({ ok: !shop.problem, problem: shop.problem });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
