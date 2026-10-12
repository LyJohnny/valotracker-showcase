// Single-user passphrase gate. Enabled only when APP_PASSPHRASE is set (i.e. when deployed).
// The auth cookie holds an HMAC of a fixed label keyed by the passphrase, so changing the
// passphrase signs every device out. Web Crypto only, so it runs in proxy and route handlers.

export const AUTH_COOKIE = 'vshop_auth';

export const authEnabled = () => Boolean(process.env.APP_PASSPHRASE);

export async function authToken(passphrase = process.env.APP_PASSPHRASE ?? ''): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('vshop-auth-v1'));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Checks an `Authorization: Bearer <passphrase>` header (used by the PC link script). */
export function bearerMatches(req: Request, secret: string | undefined) {
  const header = req.headers.get('authorization') ?? '';
  return Boolean(secret) && safeEqual(header, `Bearer ${secret}`);
}
