import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SKIN = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';
const CARD = '3f296c07-64c3-494c-923b-fe692a4fa1bd';
const weapon = (displayName: string, skins: unknown[] = []) => ({ uuid: displayName, displayName, category: 'EEquippableCategory::Rifle', displayIcon: `${displayName}.png`, shopData: null, skins });
const oldSkin = { uuid: 'prime-vandal', displayName: 'Prime Vandal', themeUuid: null, contentTierUuid: null, displayIcon: 'pv.png', wallpaper: null, chromas: [], levels: [{ uuid: 'prime-vandal-l1', displayName: 'Prime Vandal', levelItem: null, displayIcon: 'pv.png', streamedVideo: null }] };
const VALORANT_API: Record<string, unknown> = {
  '/v1/weapons': [weapon('Vandal', [oldSkin]), weapon('Sheriff'), weapon('Melee'), weapon('Odin')],
  '/v1/contenttiers': [], '/v1/currencies': [], '/v1/themes': [],
};

let content: { status: number; data?: unknown };
let contentCalls: number;

async function load() {
  vi.resetModules();
  return import('./catalog');
}

beforeEach(() => {
  contentCalls = 0;
  content = { status: 200, data: {
    skinLevels: [{ id: 'NEW-VANDAL-L1', name: 'Champions 2026 Vandal Level 1' }, { id: 'new-knife-l1', name: 'Champions 2026 Karambit' }],
    playerCards: [{ id: 'new-card', name: 'Champions 2026 Card' }],
    charmLevels: [{ id: 'blank', name: '  ' }],
  } };
  vi.stubEnv('HENRIK_API_KEY', 'k');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('https://api.henrikdev.xyz/')) {
      contentCalls += 1;
      return { ok: content.status < 400, status: content.status, json: async () => ({ data: content.data }) };
    }
    const path = new URL(url).pathname;
    if (path.startsWith('/v1/bundles/') || path.startsWith('/v1/playercards/') || path.startsWith('/v1/sprays/') || path.startsWith('/v1/buddies/')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ data: VALORANT_API[path] ?? [] }) };
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('items newer than valorant-api', () => {
  it("names a new skin from Riot's list, drawn as its weapon, and not openable", async () => {
    const { getCatalog, resolveItem } = await load();
    const item = await resolveItem(await getCatalog(), SKIN, 'new-vandal-l1');
    expect(item).toEqual({ name: 'Champions 2026 Vandal', image: 'Vandal.png', pending: true });
  });

  it('draws a knife as the melee weapon, and a catalogued skin as before', async () => {
    const { getCatalog, resolveItem } = await load();
    const catalog = await getCatalog();
    expect(await resolveItem(catalog, SKIN, 'new-knife-l1')).toMatchObject({ name: 'Champions 2026 Karambit', image: 'Melee.png' });
    expect(await resolveItem(catalog, SKIN, 'prime-vandal-l1')).toMatchObject({ name: 'Prime Vandal', image: 'pv.png', skin: { id: 'prime-vandal' } });
    expect(contentCalls).toBe(1);
  });

  it("names other new items from Riot's list, or by kind when nobody knows them", async () => {
    const { getCatalog, resolveItem } = await load();
    const catalog = await getCatalog();
    expect(await resolveItem(catalog, CARD, 'new-card')).toEqual({ name: 'Champions 2026 Card', image: null, pending: true });
    expect(await resolveItem(catalog, CARD, 'nobody-knows')).toEqual({ name: 'Player card', image: null, pending: true });
    expect(await resolveItem(catalog, 'dd3bf334-87f3-40bd-b043-682a57a8dc3a', 'blank')).toMatchObject({ name: 'Gun buddy' });
  });

  it.each([['no key', ''], ['a failing API', 'k']])('falls back to kinds with %s, and has no picture to fake', async (_label, key) => {
    vi.stubEnv('HENRIK_API_KEY', key);
    content = { status: 500 };
    const { getCatalog, resolveItem } = await load();
    expect(await resolveItem(await getCatalog(), SKIN, 'new-vandal-l1')).toEqual({ name: 'New skin', image: null, pending: true });
  });

  it('asks again ten minutes after a failure, not on every request, and keeps a success for hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    content = { status: 500 };
    const { riotNames } = await load();
    await riotNames();
    await riotNames();
    expect(contentCalls).toBe(1);
    content.status = 200;
    content.data = { playerCards: [{ id: 'c', name: 'Card' }] };
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1);
    expect((await riotNames()).get('c')).toBe('Card');
    vi.setSystemTime(Date.now() + 6 * 3600_000);
    await riotNames();
    expect(contentCalls).toBe(2);
  });

  it('survives a malformed content list', async () => {
    content = { status: 200, data: { skinLevels: 'nope', playerCards: [null, { id: 5, name: 'x' }, { id: 'ok', name: 'Fine' }] } };
    const { riotNames } = await load();
    expect([...(await riotNames())]).toEqual([['ok', 'Fine']]);
  });
});

describe('naming a new bundle from its skins', () => {
  it.each([
    [['Champions 2026 Vandal', 'Champions 2026 Karambit'], 'Champions 2026'],
    [['Glitch Sheriff'], 'Glitch'],
    [['Other Vandal', 'Arcane Odin', 'Arcane Odin'], 'Arcane'],
    // A weapon's name inside the collection's name isn't the weapon.
    [['Sheriff Star Odin'], 'Sheriff Star'],
    [['Karambit'], null],
    [[], null],
  ])('%j → %j', async (names, expected) => {
    const { bundleNameFrom, getCatalog } = await load();
    expect(bundleNameFrom(await getCatalog(), names)).toBe(expected);
  });
});
