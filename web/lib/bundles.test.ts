import { describe, expect, it, vi } from 'vitest';

vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);

import { linkSkins, type BundleRecord } from './bundles';

const record = (name: string): BundleRecord => ({
  id: null, name, price: 7100, patches: [], firstReleased: null, lastReleased: null, art: null, verticalArt: null, wikiUrl: `wiki/${name}`,
});
const skin = (name: string) => ({ id: name, name, image: null, tierColor: null });
const names = (r: BundleRecord) => r.skins?.map(s => s.name);

describe('linkSkins', () => {
  it('attaches the skins of the theme with the same name', () => {
    const [prime] = linkSkins([record('Prime')], [{ name: 'Prime', skins: [skin('Prime Vandal'), skin('Prime Axe')] }]);
    expect(names(prime)).toEqual(['Prime Vandal', 'Prime Axe']);
  });

  it('merges every theme that shares the name, since one wiki page covers all releases', () => {
    const themes = [
      { name: 'Reaver', skins: [skin('Reaver Vandal')] },
      { name: 'Reaver', skins: [skin('Reaver Karambit')] },
    ];
    expect(names(linkSkins([record('Reaver')], themes)[0])).toEqual(['Reaver Vandal', 'Reaver Karambit']);
  });

  it('matches across the punctuation the wiki and the API disagree on', () => {
    const themes = [{ name: 'Prime//2.0', skins: [skin('Prime//2.0 Odin')] }];
    expect(names(linkSkins([record('Prime 2.0')], themes)[0])).toEqual(['Prime//2.0 Odin']);
  });

  it('does not give Prime the skins of Prime 2.0', () => {
    const themes = [{ name: 'Prime//2.0', skins: [skin('Prime//2.0 Odin')] }];
    expect(names(linkSkins([record('Prime')], themes)[0])).toEqual([]);
  });

  it('gives a mixed pack with no theme an empty list rather than nothing', () => {
    expect(linkSkins([record('Run It Back')], [{ name: 'Prime', skins: [skin('Prime Vandal')] }])[0].skins).toEqual([]);
  });

  it('never matches on an empty key', () => {
    const themes = [{ name: '//', skins: [skin('Ghost skin')] }];
    expect(linkSkins([record('!!!')], themes)[0].skins).toEqual([]);
  });

  it('survives there being no themes at all, and leaves the stored records untouched', () => {
    const stored = [record('Prime')];
    expect(linkSkins(stored, [])[0].skins).toEqual([]);
    expect(stored[0]).not.toHaveProperty('skins');
  });
});
