import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Runs public/sw.js against an in-memory Cache Storage and a scripted network.
const ORIGIN = 'https://vt.test';
const SRC = readFileSync(path.join(import.meta.dirname, '../public/sw.js'), 'utf8');

const OLD = '<html><link rel="stylesheet" href="/_next/static/chunks/old.css"><script src="/_next/static/chunks/old.js"></script>old</html>';
const NEW = '<html><link rel="preload" href="/_next/static/media/f.woff2"><link rel="stylesheet" href="/_next/static/chunks/new.css"><script src="/_next/static/chunks/new.js"></script>new</html>';

type Net = (url: string) => Promise<Response>;
const abs = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
const page = (html: string, status = 200) => new Response(html, { status, headers: { 'content-type': 'text/html' } });
// What fetch() gives a service worker for a navigation the server redirects (status 0, not ok).
const redirect = (): Response => Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, status: { value: 0 }, ok: { value: false }, clone: { value: redirect } }) as Response;
const never = () => new Promise<Response>(() => {});

let stores: Map<string, Map<string, Response>>;
let net: Net;
let fetched: string[];
let navigated: string[];
let onFetch: (e: unknown) => void;
let diskFull: boolean;

function boot() {
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      match: async (r: string | { url: string }) => m.get(abs(r))?.clone(),
      put: async (r: string | { url: string }, res: Response) => {
        if (diskFull) throw new Error('QuotaExceededError');
        m.set(abs(r), res);
      },
      delete: async (r: string | { url: string }) => m.delete(abs(r)),
      keys: async () => [...m.keys()].map(u => new Request(u)),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
    match: async (r: string | { url: string }) => {
      for (const m of stores.values()) if (m.has(abs(r))) return m.get(abs(r))!.clone();
    },
  };
  const fetch = (r: string | { url: string }) => {
    fetched.push(new URL(abs(r)).pathname);
    return net(abs(r));
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    addEventListener: (t: string, fn: (e: unknown) => void) => void (handlers[t] = fn),
    skipWaiting: () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => [{ url: `${ORIGIN}/`, navigate: async (u: string) => void navigated.push(u) }],
    },
  };
  new Function('self', 'caches', 'fetch', 'location', SRC)(self, caches, fetch, new URL(ORIGIN));
  onFetch = handlers.fetch;
}

/** Dispatches a fetch the way the browser does; `done` settles the work it does after answering. */
async function request(p: string, mode = 'navigate') {
  let answer: Promise<Response> | undefined;
  const later: Promise<unknown>[] = [];
  onFetch({
    request: { url: ORIGIN + p, method: 'GET', mode, destination: mode === 'navigate' ? 'document' : 'script' },
    respondWith: (r: Promise<Response>) => void (answer = Promise.resolve(r)),
    waitUntil: (r: Promise<unknown>) => void later.push(r),
  });
  if (!answer) throw new Error('not answered by the service worker');
  return { res: answer, done: async () => { await answer!.catch(() => {}); await Promise.all(later); await flush(); } };
}
const flush = () => new Promise(r => setTimeout(r, 0));
const kept = (p: string) => stores.get('app-v1')?.has(ORIGIN + p) ?? false;

/** Serves `html` for the page and 200s for every build file. */
const site = (html: string): Net => async url => (new URL(url).pathname === '/' ? page(html) : new Response('x'));

beforeEach(() => {
  stores = new Map();
  fetched = [];
  navigated = [];
  diskFull = false;
  net = site(OLD);
  boot();
});

async function launch(p = '/') {
  const r = await request(p);
  const res = await r.res;
  await r.done();
  return res;
}

describe('the app page', () => {
  it('opens from the kept copy at once, even while the network hangs', async () => {
    await launch();
    net = never;
    const r = await request('/');
    const res = await Promise.race([r.res, new Promise<null>(ok => setTimeout(() => ok(null), 50))]);
    expect(res).not.toBeNull();
    expect(await res!.text()).toContain('old');
  });

  it('comes from the network on the very first launch, and is kept with its build files', async () => {
    const res = await launch();
    expect(await res.text()).toContain('old');
    expect(kept('/')).toBe(true);
    expect(kept('/_next/static/chunks/old.css')).toBe(true);
    expect(kept('/_next/static/chunks/old.js')).toBe(true);
  });

  it('after a deploy: this launch opens the old copy, the next one the new build, with no network for it', async () => {
    await launch();
    net = site(NEW);
    expect(await (await launch()).text()).toContain('old');
    for (const f of ['chunks/new.css', 'chunks/new.js', 'media/f.woff2']) expect(kept(`/_next/static/${f}`)).toBe(true);
    net = never;
    expect(await (await (await request('/')).res).text()).toContain('new');
    const css = await request('/_next/static/chunks/new.css', 'no-cors');
    expect(await Promise.race([css.res, new Promise<null>(ok => setTimeout(() => ok(null), 50))])).not.toBeNull();
  });

  it('fetches build files it already has only once (two launches on the same build)', async () => {
    await launch();
    await launch();
    fetched = [];
    await launch();
    expect(fetched).toEqual(['/']);
  });

  it('is the same kept page for /?tab=friends (a notification tap)', async () => {
    await launch();
    net = never;
    const r = await request('/?tab=friends');
    expect(await (await r.res).text()).toContain('old');
  });

  it('signed out: drops the kept copy and takes the open window to the server, so the next load signs in', async () => {
    await launch();
    net = async () => redirect();
    await launch();
    expect(kept('/')).toBe(false);
    expect(navigated).toEqual([`${ORIGIN}/`]);
    const res = await launch();
    expect(res.type).toBe('opaqueredirect');
  });

  it('a 403 drops the copy too', async () => {
    await launch();
    net = async () => page('no', 403);
    await launch();
    expect(kept('/')).toBe(false);
  });

  it('keeps the copy through a server error or no network', async () => {
    await launch();
    net = async () => page('down', 503);
    expect(await (await launch()).text()).toContain('old');
    net = () => Promise.reject(new TypeError('offline'));
    expect(await (await launch()).text()).toContain('old');
    expect(kept('/')).toBe(true);
    expect(navigated).toEqual([]);
  });

  it('first launch with no network and nothing kept fails as a network error', async () => {
    net = () => Promise.reject(new TypeError('offline'));
    await expect((await request('/')).res).rejects.toThrow('offline');
  });

  it('first launch with a full disk still opens, on every launch', async () => {
    diskFull = true;
    expect(await (await launch()).text()).toContain('old');
    expect(await (await launch()).text()).toContain('old');
    expect(kept('/')).toBe(false);
  });

  it('first launch does not wait for the build files to be kept (one that never answers)', async () => {
    net = async url => (url.endsWith('old.js') ? never() : site(OLD)(url));
    const r = await request('/');
    const res = await Promise.race([r.res, new Promise<null>(ok => setTimeout(() => ok(null), 50))]);
    expect(await res!.text()).toContain('old');
    expect(kept('/')).toBe(false);
  });

  it('keeps a new page only once all its build files are kept; one that can\'t be kept whole drops the old copy', async () => {
    await launch();
    net = async url => (url.endsWith('new.js') ? new Response('', { status: 500 }) : site(NEW)(url));
    await launch();
    // Not the new page (its script is missing) and not the old one (its files go with later trims).
    expect(kept('/')).toBe(false);
    net = site(NEW);
    expect(await (await launch()).text()).toContain('new');
    expect(kept('/')).toBe(true);
  });

  it('a full disk while keeping the build files drops the copy rather than strand it', async () => {
    await launch();
    net = site(NEW);
    diskFull = true;
    await launch();
    expect(kept('/')).toBe(false);
  });

  it('a .json mentioned in the page is not taken for a .js build file', async () => {
    net = site(OLD.replace('old</html>', '"/_next/static/x/data.json"old</html>'));
    await launch();
    expect(fetched).not.toContain('/_next/static/x/data.js');
    expect(kept('/')).toBe(true);
  });

  it('signing out while a save is under way: the page is not put back', async () => {
    await launch();
    net = site(NEW);
    let release!: () => void;
    const held = new Promise<void>(ok => (release = ok));
    net = async url => (url.endsWith('new.js') ? held.then(() => new Response('x')) : site(NEW)(url));
    const r = await request('/');
    await r.res;
    const out = await request('/api/logout');
    await out.done();
    release();
    await r.done();
    expect(kept('/')).toBe(false);
  });

  it('keeps only the content type of the page, not its compression headers', async () => {
    net = async url => (new URL(url).pathname === '/'
      ? new Response(OLD, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'br' } })
      : new Response('x'));
    await launch();
    const res = stores.get('app-v1')!.get(`${ORIGIN}/`)!;
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('a bad page an older worker kept (503) is not served: the network answers', async () => {
    stores.set('app-v1', new Map([[`${ORIGIN}/`, page('APP_PASSPHRASE is not set', 503)]]));
    expect(await (await launch()).text()).toContain('old');
    expect(navigated).toEqual([]);
  });

  it('signing out drops the kept page, so the next launch goes to the sign-in form', async () => {
    await launch();
    net = async () => redirect();
    const r = await request('/api/logout');
    await r.done();
    expect(kept('/')).toBe(false);
  });

  it('never keeps an error page as the app', async () => {
    net = async () => page('down', 503);
    await launch();
    expect(kept('/')).toBe(false);
  });
});

describe('other requests', () => {
  it('build files: a kept copy is served without the network; a missing one is fetched once and kept', async () => {
    let r = await request('/_next/static/chunks/a.js', 'no-cors');
    await r.done();
    expect(kept('/_next/static/chunks/a.js')).toBe(true);
    fetched = [];
    r = await request('/_next/static/chunks/a.js', 'no-cors');
    await r.res;
    expect(fetched).toEqual([]);
  });

  it('a build file the server no longer has is not kept', async () => {
    net = async () => new Response('gone', { status: 404 });
    const r = await request('/_next/static/chunks/gone.js', 'no-cors');
    expect((await r.res).status).toBe(404);
    expect(kept('/_next/static/chunks/gone.js')).toBe(false);
  });

  it('the sign-in page stays network first', async () => {
    net = async () => page('login form');
    await launch('/login');
    net = async () => page('login form v2');
    expect(await (await launch('/login')).text()).toBe('login form v2');
  });

  it('leaves API calls to the network', async () => {
    onFetch({
      request: { url: `${ORIGIN}/api/shop`, method: 'GET', mode: 'cors', destination: '' },
      respondWith: vi.fn(() => { throw new Error('should not answer'); }),
      waitUntil: () => {},
    });
  });
});
