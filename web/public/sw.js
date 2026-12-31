// Offline support: the app page and its build files cache-first (refreshed in the background), skin art cache-first.
// Shop data itself is cached by the page in localStorage.
const APP_CACHE = 'app-v1';
// v2: v1 kept every image forever, as opaque responses, which browsers pad heavily against the
// storage quota. Running out of quota can evict the whole origin, sign-in included.
const IMG_CACHE = 'img-v2';
// iOS reads every Cache Storage entry, in every cache, on the first cache access after a cold start
// (~0.35 ms each), and the first skin image waits for it. Everyday use touches ~40 images; opening
// every weapon once fills 500. Art evicted here is still in the HTTP cache (the CDN sends 14 days).
const IMG_MAX = 200;
// One build is ~12 files, and every deploy brings new ones; this keeps the last few builds.
const APP_MAX = 40;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys()
    .then(names => Promise.all(names.filter(n => n !== APP_CACHE && n !== IMG_CACHE).map(n => caches.delete(n))))
    // Caches already past the caps (a phone that ran an older version) shrink now, not on the next miss.
    .then(() => Promise.all([caches.open(IMG_CACHE).then(c => trim(c, IMG_MAX)), caches.open(APP_CACHE).then(c => trim(c, APP_MAX))]))
    .then(() => self.clients.claim()),
));

// Oldest first out; a cache lists its entries in the order they were added.
async function trim(cache, max) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(keys.length - max, 0)).map(k => cache.delete(k)));
}
let putsSinceTrim = 0;
async function trimImages(cache) {
  if (++putsSinceTrim < 25) return;
  putsSinceTrim = 0;
  await trim(cache, IMG_MAX);
}

// Shop alerts sent by the daily cron.
self.addEventListener('push', e => {
  let data = { title: 'ValoTracker', body: 'Your shop changed.' };
  try { data = { ...data, ...e.data.json() }; } catch {}
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/icons/192',
    badge: '/icons/192',
    // A tag of its own per push: a notification that shares the tag of one still in Notification Center
    // replaces it silently, with no banner or sound, so a day left unread hid every push after it.
    tag: `vshop-${Date.now()}`,
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const open = list.find(c => c.url.includes(self.location.origin));
      return open ? open.focus() : self.clients.openWindow('/?tab=store');
    }),
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'media.valorant-api.com' && req.destination === 'image') {
    e.respondWith(
      caches.open(IMG_CACHE).then(async cache => {
        const hit = await cache.match(req.url);
        if (hit) return hit;
        try {
          // The host allows any origin, so ask with CORS: a readable response can be checked
          // before it is kept, and isn't padded against the quota the way an opaque one is.
          const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
          if (res.ok) {
            await cache.put(req.url, res.clone());
            trimImages(cache);
          }
          return res;
        } catch {
          return fetch(req);
        }
      }),
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // The app's page, answered from the copy kept last time so the first paint never waits on the network:
  // iOS reveals an installed app at a fixed moment after the tap, and a page still on its way shows as a
  // white frame (screen recording, 2026-10-01). A fresh copy is fetched alongside for the next launch;
  // UpdateWatcher moves this one to the new build without a visible reload.
  if (req.mode === 'navigate' && url.pathname === '/') {
    e.respondWith(caches.open(APP_CACHE).then(async cache => {
      const found = await cache.match(PAGE);
      const kept = found && found.ok ? found : null;
      const asked = Date.now();
      const fresh = fetch(req);
      // Saved on the side: a full disk or a slow build file never holds up the page itself.
      e.waitUntil(fresh.then(res => savePage(cache, res.clone(), Boolean(kept), asked)).catch(() => {}));
      return kept || fresh;
    }));
    return;
  }

  // Build files are named after their content: a kept copy is always the right one.
  if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith(caches.open(APP_CACHE).then(async cache => (await cache.match(req)) || keep(cache, req)));
    return;
  }

  // Any other page (the sign-in form): network first, the last copy offline.
  if (req.mode === 'navigate') {
    // Signing out: the next launch must not open the app from the kept page first.
    if (url.pathname === '/api/logout') {
      signedOutAt = Date.now();
      e.waitUntil(caches.open(APP_CACHE).then(c => c.delete(PAGE)));
    }
    e.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(APP_CACHE).then(c => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || Response.error())),
    );
  }
});

// The app page is kept under one key: `/?tab=friends` (a notification tap) is the same page.
const PAGE = '/';
// A save already under way when you sign out must not put the page back.
let signedOutAt = 0;

async function keep(cache, req) {
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

/** Keeps the fresh page for the next launch, once all its build files are kept too, so the copy never
 *  points at files that are gone (Vercel serves only the current build's). */
async function savePage(cache, res, kept, asked) {
  if (res.ok) {
    const html = await res.text();
    // Once per launch: the files of builds long gone are never asked for again. Before the puts, because
    // WebKit keeps a re-put entry where it first was, so the page itself can be the oldest entry.
    await trim(cache, APP_MAX);
    const files = new Set(html.match(/\/_next\/static\/[^"'\s\\)?]+?\.(?:css|js|woff2)(?=["'\s\\)?])/g) ?? []);
    const got = await Promise.all([...files].map(async f => Boolean(await cache.match(f)) || (await keep(cache, f)).ok)).catch(() => []);
    // Asked for before a sign-out: that page belongs to the session that just ended.
    if (signedOutAt >= asked) return;
    // A page that can't be kept whole (a file failing, a full disk) drops the old copy too: its files go
    // with later trims, and opening from the network beats opening a page whose scripts are gone.
    if (got.length === files.size && got.every(Boolean)) await cache.put(PAGE, new Response(html, { headers: { 'content-type': res.headers.get('content-type') ?? 'text/html' } }));
    else await cache.delete(PAGE);
  } else if (res.type === 'opaqueredirect' || (res.status >= 400 && res.status < 500)) {
    // Signed out (the server sends the page to /login): the kept copy would open an app that can't load
    // anything. Drop it and take the open window to the server's answer.
    await cache.delete(PAGE);
    if (kept) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  }
  // A 5xx or no network keeps the copy: the deploy may be down for a moment, the app still opens.
}
