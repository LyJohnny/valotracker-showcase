import { NextResponse, type NextRequest } from 'next/server';
import { AUTH_COOKIE, authEnabled, authToken, safeEqual } from '@/lib/auth';

export async function proxy(request: NextRequest) {
  if (!authEnabled()) {
    // Deployed without a passphrase (a preview whose env lacks it): closed, not open to anyone.
    if (process.env.VERCEL_ENV) return new Response('APP_PASSPHRASE is not set for this deployment.', { status: 503 });
    return NextResponse.next();
  }
  const cookie = request.cookies.get(AUTH_COOKIE)?.value ?? '';
  if (safeEqual(cookie, await authToken())) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith('/api/')) return Response.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.redirect(new URL('/login', request.url));
}

export const config = {
  // Everything except static assets, PWA files, the login flow, and endpoints with their own auth.
  matcher: ['/((?!_next/static|_next/image|login|api/login|api/cron|api/session|manifest.webmanifest|icons/|splash/|icon|apple-icon|mask-icon|sw.js).*)'],
};
