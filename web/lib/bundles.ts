// Bundle release history. Riot publishes no archive of past bundles, so the release
// patches come from the VALORANT Fandom wiki's "Cosmetic Collections" category and are
// joined to valorant-api.com for the uuid and the shop art.
import { readJson, writeJson } from './storage';
import type { ThemeSkin } from './catalog';

const WIKI = 'https://valorant.fandom.com/api.php';
// Fandom answers 402 to requests that arrive without a User-Agent.
const HEADERS = { 'User-Agent': 'ValoTracker/1.0 (personal project)' };
const CONCURRENCY = 3;
const GAP = 80;
const RETRIES = 3;

export interface BundleRecord {
  id: string | null;
  name: string;
  price: number | null;
  patches: string[];
  firstReleased: string | null;
  lastReleased: string | null;
  art: string | null;
  verticalArt: string | null;
  wikiUrl: string;
  /** Added when the archive is served, so it is absent from copies cached by older clients. */
  skins?: ThemeSkin[];
}

interface CategoryMember { title: string; ns: number }
interface CategoryResponse {
  query: { categorymembers: CategoryMember[] };
  continue?: { cmcontinue: string };
}
interface ParseResponse { parse?: { wikitext: { '*': string } } }
interface ApiBundle {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  verticalPromoImage: string | null;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Fandom sheds load with sporadic 429s even at a polite rate, and Cloudflare answers a bot
// challenge with an HTML body under a 200 — so neither the status nor the body is trusted alone.
async function wiki<T>(params: Record<string, string>): Promise<T> {
  const url = `${WIKI}?${new URLSearchParams({ format: 'json', ...params })}`;
  let last = '';
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    if (attempt) await sleep(1000 * 2 ** attempt);
    // No cache-busting: letting Cloudflare serve its copy is both faster and friendlier,
    // and the archive is only rebuilt weekly anyway.
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) {
      last = `HTTP ${res.status}`;
      continue;
    }
    const text = await res.text();
    if (!text.startsWith('{')) {
      last = 'HTML body (bot challenge)';
      continue;
    }
    return JSON.parse(text) as T;
  }
  throw new Error(`wiki ${params.page ?? params.list}: ${last}`);
}

// Minor versions are written both "6.0" and "6.00" across the wiki; pad so the two join.
const normPatch = (v: string) => v.trim().replace(/^v/i, '').replace(/^(\d+)\.(\d+)/, (_, maj, min) => `${maj}.${min.padStart(2, '0')}`);

// Match key for the wiki <-> valorant-api join: the two spell bundle names differently
// ("Duo's Day // Odd Egg Capsule" vs "Duo's Day Odd Egg"), so drop everything but letters.
const matchKey = (name: string) => name.toLowerCase().replace(/\s+(collection|capsule|bundle)\b/g, '').replace(/[^a-z0-9]/g, '');

// Infobox fields run until the next "|field=" line or the closing "}}", and values are
// often multi-line lists, so this can't be a single-line match.
function infoboxField(wikitext: string, name: string): string | null {
  const start = wikitext.indexOf('{{Infobox Cosmetic');
  if (start < 0) return null;
  const re = new RegExp(String.raw`^\|${name}\s*=([\s\S]*?)(?=^\|[a-zA-Z]+\s*=|^\}\})`, 'm');
  return re.exec(wikitext.slice(start))?.[1].trim() ?? null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Maps every patch version to its release date, from the wiki's Patch Notes table.
async function fetchPatchDates(): Promise<Map<string, string>> {
  const res = await wiki<ParseResponse>({ action: 'parse', page: 'Patch Notes', prop: 'wikitext' });
  const wikitext = res.parse?.wikitext['*'] ?? '';
  const dates = new Map<string, string>();
  // Table rows read "|{{patchv|12.00}}\n|January 6th, 2026".
  for (const m of wikitext.matchAll(/\{\{patchv\|([^}|#]+)[^}]*\}\}\s*\n\|\s*([A-Z][a-z]+)\s+(\d{1,2})(?:st|nd|rd|th),\s*(\d{4})/g)) {
    const month = MONTHS.indexOf(m[2].toLowerCase());
    if (month < 0) continue;
    dates.set(normPatch(m[1]), `${m[4]}-${String(month + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`);
  }
  return dates;
}

async function fetchTitles(): Promise<string[]> {
  const titles: string[] = [];
  let cmcontinue: string | undefined;
  do {
    const res = await wiki<CategoryResponse>({
      action: 'query',
      list: 'categorymembers',
      cmtitle: 'Category:Cosmetic Collections',
      cmlimit: '500',
      ...(cmcontinue ? { cmcontinue } : {}),
    });
    // ns 0 is the article namespace; the category also lists Template: and Category: pages.
    titles.push(...res.query.categorymembers.filter(m => m.ns === 0).map(m => m.title));
    cmcontinue = res.continue?.cmcontinue;
  } while (cmcontinue);
  return titles;
}

interface WikiBundle { title: string; price: number | null; patches: string[] }

function parsePage(title: string, wikitext: string): WikiBundle | null {
  const type = infoboxField(wikitext, 'type');
  // "type" says how the collection was obtained. Only "{{VP|8,700}} [[Bundle]]" (some pages
  // add "per") was sold as a bundle — the rest are battle pass, agent contract or code drops.
  if (!type || !/\[\[Bundle\]\]/i.test(type)) return null;
  const price = /\{\{VP\|([\d,]+)\}\}/.exec(type);
  const patch = infoboxField(wikitext, 'patch') ?? '';
  return {
    title,
    price: price ? Number(price[1].replace(/,/g, '')) : null,
    // Re-released bundles list one {{patch|x}} per run.
    patches: [...patch.matchAll(/\{\{patch\|([^}|#]+)/g)].map(m => normPatch(m[1])),
  };
}

// Fandom sits behind Cloudflare, which starts serving bot challenges if ~490 pages are
// pulled any faster than this.
async function crawlPages(titles: string[]): Promise<WikiBundle[]> {
  const found: WikiBundle[] = [];
  let next = 0;
  const worker = async () => {
    while (next < titles.length) {
      const title = titles[next++];
      try {
        const res = await wiki<ParseResponse>({ action: 'parse', page: title, prop: 'wikitext' });
        const wikitext = res.parse?.wikitext['*'];
        const bundle = wikitext && parsePage(title, wikitext);
        if (bundle) found.push(bundle);
      } catch (e) {
        // One bad page shouldn't sink a 490-page crawl.
        console.warn(`[bundles] ${title}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await sleep(GAP);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return found;
}

async function fetchApiBundles(): Promise<Map<string, ApiBundle>> {
  const res = await fetch('https://valorant-api.com/v1/bundles');
  if (!res.ok) throw new Error(`valorant-api bundles: HTTP ${res.status}`);
  const { data } = (await res.json()) as { data: ApiBundle[] };
  const byKey = new Map<string, ApiBundle>();
  // First one wins; valorant-api carries duplicate names for re-released bundles.
  for (const b of data) if (!byKey.has(matchKey(b.displayName))) byKey.set(matchKey(b.displayName), b);
  return byKey;
}

const ARCHIVE_KEY = 'bundles.json';
const MAX_AGE = 7 * 24 * 3600_000;

export interface BundleArchive {
  builtAt: number;
  records: BundleRecord[];
}

/** The stored archive, or null when it has never been built. */
export async function readArchive() {
  return readJson<BundleArchive>(ARCHIVE_KEY);
}

/** Crawls the wiki and replaces the stored archive. Called by the daily cron. */
export async function refreshArchive(): Promise<BundleArchive> {
  const archive = { builtAt: Date.now(), records: await buildBundleArchive() };
  await writeJson(ARCHIVE_KEY, archive);
  return archive;
}

/**
 * Attaches each bundle's skins by matching its name to the skin themes. A wiki page covers
 * every release of a collection, so same-named themes are merged (Reaver's three drops are
 * one record). Mixed packs like Run It Back have no theme of their own and get none.
 */
export function linkSkins(records: BundleRecord[], themes: { name: string; skins: ThemeSkin[] }[]): BundleRecord[] {
  const byKey = new Map<string, ThemeSkin[]>();
  for (const t of themes) {
    const key = matchKey(t.name);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), ...t.skins]);
  }
  return records.map(r => ({ ...r, skins: byKey.get(matchKey(r.name)) ?? [] }));
}

/** True when the archive is missing or older than a week. */
export async function archiveIsStale() {
  const archive = await readArchive();
  return !archive || Date.now() - archive.builtAt > MAX_AGE;
}

/** Crawls the whole wiki category and returns every purchasable bundle, newest first. */
export async function buildBundleArchive(): Promise<BundleRecord[]> {
  const [titles, dates, art] = await Promise.all([fetchTitles(), fetchPatchDates(), fetchApiBundles()]);
  const bundles = await crawlPages(titles);

  const records = bundles.map(({ title, price, patches }): BundleRecord => {
    const name = title.replace(/\s+Collection$/, '');
    const released = patches.map(p => dates.get(p)).filter((d): d is string => Boolean(d)).sort();
    const hit = art.get(matchKey(title)) ?? art.get(matchKey(name));
    return {
      id: hit?.uuid ?? null,
      name,
      price,
      patches,
      firstReleased: released[0] ?? null,
      lastReleased: released.at(-1) ?? null,
      art: hit?.displayIcon ?? null,
      verticalArt: hit?.verticalPromoImage ?? null,
      wikiUrl: `https://valorant.fandom.com/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    };
  });
  // Undated bundles sort last rather than first.
  records.sort((a, b) => (b.firstReleased ?? '').localeCompare(a.firstReleased ?? '') || a.name.localeCompare(b.name));
  return records;
}
