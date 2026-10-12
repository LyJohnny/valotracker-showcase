import { AUTH_COOKIE, authToken, safeEqual } from '@/lib/auth';
import { clientKey, lockedFor, recordAttempt } from '@/lib/throttle';

export async function POST(req: Request) {
  const who = clientKey(req);
  // Checked before the passphrase is even read: a locked-out caller learns nothing from trying.
  if (await lockedFor(who)) return new Response(null, { status: 303, headers: { Location: '/login?e=2' } });
  const form = await req.formData();
  const given = String(form.get('passphrase') ?? '');
  const ok = Boolean(process.env.APP_PASSPHRASE) && safeEqual(await authToken(given), await authToken());
  await recordAttempt(who, ok);
  const res = new Response(null, { status: 303, headers: { Location: ok ? '/' : '/login?e=1' } });
  if (ok) {
    res.headers.append('Set-Cookie', `${AUTH_COOKIE}=${await authToken()}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
  }
  return res;
}
