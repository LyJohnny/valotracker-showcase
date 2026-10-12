// Fills web/.data with a made-up account so the app runs on a machine that has no Riot
// session: a shop with a Night Market and an Accessories tab, 40 matches, a wishlist and owned skins.
// Assets are real (valorant-api.com); everything about the account is invented.
//   node scripts/seed-demo.mjs          refuses to touch an existing .data
//   node scripts/seed-demo.mjs --force  overwrites it
import { promises as fs } from 'node:fs';
import path from 'node:path';

const DATA = path.join(process.cwd(), '.data');
const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
const SKIN_TYPE = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';
const KC = '85ca954a-41f2-ce94-9b45-8ca3dd39a00d';
const ACC_TYPE = { spray: 'd5f120f8-ff8c-4aac-92ea-f2b5acbe9475', buddy: 'dd3bf334-87f3-40bd-b043-682a57a8dc3a', card: '3f296c07-64c3-494c-923b-fe692a4fa1bd', title: 'de7caa6b-adf7-4588-bbd1-143831e786c6' };
const ME = 'demo-puuid-me';

const exists = await fs.stat(DATA).then(() => true, () => false);
if (exists && !process.argv.includes('--force')) {
  console.error('.data already exists — this may be your real session. Re-run with --force to overwrite.');
  process.exit(1);
}

const api = async p => (await (await fetch(`https://valorant-api.com${p}`)).json()).data;
const [skins, bundles, maps, agents, weapons, sprays, buddies, cards, titles] = await Promise.all([
  api('/v1/weapons/skins'), api('/v1/bundles'), api('/v1/maps'), api('/v1/agents?isPlayableCharacter=true'), api('/v1/weapons'),
  api('/v1/sprays'), api('/v1/buddies'), api('/v1/playercards'), api('/v1/playertitles'),
]);
// The act being played and the one before it, so the act picker has two to choose from.
const actList = (await api('/v1/seasons')).filter(x => x.type?.endsWith('Act') && Date.parse(x.startTime) <= Date.now()).sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));

// Deterministic, so two runs seed the same account.
let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = list => list[Math.floor(rand() * list.length)];

const sellable = skins.filter(s => s.contentTierUuid && s.levels?.[0]?.uuid);
const offer = (s, price) => ({ OfferID: s.levels[0].uuid, Cost: { [VP]: price }, Rewards: [{ ItemTypeID: SKIN_TYPE, ItemID: s.levels[0].uuid, Quantity: 1 }] });
const write = async (name, data) => {
  const file = path.join(DATA, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data, null, 2));
};

/* ---------- shop ---------- */

const daily = Array.from({ length: 4 }, () => pick(sellable));
const night = Array.from({ length: 6 }, () => pick(sellable));
const featured = bundles.find(b => b.displayName === 'Prime') ?? bundles[0];
const bundleSkins = sellable.filter(s => s.displayName.startsWith('Prime ')).slice(0, 5);
const DAY = 86400;
// Accessories tab: one of each kind, as Riot sells them (Kingdom Credits, a week at a time).
const accessory = (type, id, kc) => ({ ContractID: 'demo-contract', Offer: { OfferID: id, Cost: { [KC]: kc }, Rewards: [{ ItemTypeID: type, ItemID: id, Quantity: 1 }] } });
const accessories = [
  accessory(ACC_TYPE.spray, pick(sprays).uuid, 2000),
  accessory(ACC_TYPE.buddy, pick(buddies).levels[0].uuid, 3000),
  accessory(ACC_TYPE.card, pick(cards).uuid, 2500),
  accessory(ACC_TYPE.title, pick(titles.filter(t => t.titleText)).uuid, 1500),
];

const storefront = {
  FeaturedBundle: {
    BundleRemainingDurationInSeconds: 6 * DAY,
    Bundle: {
      ID: 'demo-bundle', DataAssetID: featured.uuid, CurrencyID: VP, WholesaleOnly: false, DurationRemainingInSeconds: 6 * DAY,
      Items: bundleSkins.map(s => ({ Item: { ItemTypeID: SKIN_TYPE, ItemID: s.levels[0].uuid, Amount: 1 }, BasePrice: 1775, CurrencyID: VP, DiscountPercent: 0.2, DiscountedPrice: 1420, IsPromoItem: false })),
      TotalBaseCost: { [VP]: 8875 }, TotalDiscountedCost: { [VP]: 7100 },
    },
  },
  SkinsPanelLayout: {
    SingleItemOffers: daily.map(s => s.levels[0].uuid),
    SingleItemStoreOffers: daily.map(s => offer(s, pick([875, 1275, 1775, 2475]))),
    SingleItemOffersRemainingDurationInSeconds: DAY - 3600,
  },
  BonusStore: {
    BonusStoreRemainingDurationInSeconds: 9 * DAY,
    BonusStoreOffers: night.map((s, i) => {
      const base = pick([1275, 1775, 2475, 4350]);
      const pct = [12, 25, 33, 41, 48, 9][i];
      return { BonusOfferID: `demo-nm-${i}`, Offer: offer(s, base), DiscountPercent: pct, DiscountCosts: { [VP]: Math.round(base * (1 - pct / 100)) } };
    }),
  },
  AccessoryStore: { StorefrontID: 'demo-accessories', AccessoryStoreRemainingDurationInSeconds: 4 * DAY, AccessoryStoreOffers: accessories },
};
const now = Date.now();
await write('latest.json', { fetchedAt: now, nextChangeAt: now + (DAY - 3600) * 1000, storefront, wallet: { [VP]: 3150, 'e59aa87c-4cbf-517a-5983-6e81511be9b7': 85, '85ca954a-41f2-ce94-9b45-8ca3dd39a00d': 6400 } });
await write('account.json', { gameName: 'DemoPlayer', tagLine: 'DEMO', region: 'na', shard: 'na', linkedAt: new Date(now).toISOString(), lastRefresh: new Date(now).toISOString() });
// One owned and one wished-for skin land in the Night Market so both flags are visible there.
await write('owned.json', [night[0].uuid, ...bundleSkins.slice(0, 2).map(s => s.uuid)]);
await write('wishlist.json', [night[1].uuid, daily[0].uuid]);

/* ---------- matches ---------- */

const playable = maps.filter(m => m.mapUrl && m.tacticalDescription);
const names = ['Sova main', 'jett diff', 'Wardell fan', 'okok', 'smoke pls', 'xX_Reyna_Xx', 'plant B', 'eco round', 'ninja defuse'];
const guns = weapons.filter(w => ['Vandal', 'Phantom', 'Operator', 'Sheriff', 'Spectre', 'Ghost'].includes(w.displayName));
const CEREMONIES = ['CeremonyDefault', 'CeremonyDefault', 'CeremonyDefault', 'CeremonyFlawless', 'CeremonyClutch', 'CeremonyThrifty', 'CeremonyAce'];
const ENDINGS = [['Elimination', 'Eliminated'], ['Elimination', 'Eliminated'], ['Defuse', 'Bomb defused'], ['Detonate', 'Bomb detonated'], ['', 'Round timer expired']];
const ids = [];
const rr = [];
// Riot sends match details with every name blank; the app keeps names it resolved in names.json.
const knownNames = { [ME]: 'DemoPlayer#DEMO' };

for (let n = 0; n < 40; n++) {
  const id = `demo-match-${String(n).padStart(2, '0')}`;
  const at = now - (n * 9 + 2) * 3600_000;
  const won = rand() < 0.55;
  const mine = won ? 13 : 4 + Math.floor(rand() * 8);
  const theirs = won ? 3 + Math.floor(rand() * 9) : 13;
  const total = mine + theirs;
  const map = pick(playable);
  const players = Array.from({ length: 10 }, (_, i) => {
    const kills = 6 + Math.floor(rand() * 20);
    return {
      // The same nine people every match, as a regular five-stack and their usual opponents would be.
      subject: i === 0 ? ME : `demo-puuid-${i}`,
      gameName: '', tagLine: '', isObserver: false,
      characterId: pick(agents).uuid, teamId: i < 5 ? 'Blue' : 'Red', competitiveTier: 12 + Math.floor(rand() * 6),
      stats: { score: kills * 270 + Math.floor(rand() * 900), kills, deaths: 8 + Math.floor(rand() * 12), assists: Math.floor(rand() * 10), roundsPlayed: total },
    };
  });
  // One player per match stays unnamed, to show the agent-name fallback.
  players.forEach((p, i) => { if (i > 0 && i !== 7) knownNames[p.subject] = `${names[i - 1]}#NA1`; });
  let blue = 0;
  const roundResults = Array.from({ length: total }, (_, r) => {
    const blueWins = blue < mine && (total - r > mine - blue ? rand() < mine / total : true);
    if (blueWins) blue += 1;
    const [roundResultCode, roundResult] = pick(ENDINGS);
    // Blue attacks the first half; Riot names the winners' side.
    const attackers = r < 12 ? 'Blue' : 'Red';
    return {
      roundNum: r, winningTeam: blueWins ? 'Blue' : 'Red', winningTeamRole: (blueWins ? 'Blue' : 'Red') === attackers ? 'Attacker' : 'Defender',
      roundResultCode, roundResult, roundCeremony: pick(CEREMONIES),
      playerStats: players.map((p, i) => ({
        subject: p.subject,
        kills: Array.from({ length: rand() < 0.5 ? 0 : rand() < 0.8 ? 1 : 3 }, (_, k) => ({
          killer: p.subject, victim: players[(i + 5 + k) % 10 < 5 === i < 5 ? (i + 5) % 10 : (i + 5 + k) % 10].subject, assistants: [],
          roundTime: Math.floor(rand() * 80_000), gameTime: r * 100_000,
          finishingDamage: { damageType: 'Weapon', damageItem: pick(guns).uuid.toUpperCase(), isSecondaryFireMode: false },
        })),
        damage: [{ receiver: players[(i + 5) % 10].subject, damage: 60 + Math.floor(rand() * 160), legshots: 1, bodyshots: 3, headshots: rand() < 0.3 ? 1 : 0 }],
        // The gun held at the start of the round; pistol rounds start on a sidearm.
        economy: { weapon: (r % 12 === 0 ? guns.find(g => g.displayName === 'Ghost') ?? pick(guns) : pick(guns)).uuid.toUpperCase(), loadoutValue: r % 12 === 0 ? 800 : 3900 },
      })),
    };
  });
  const raw = {
    matchInfo: { matchId: id, mapId: map.mapUrl, seasonId: (n < 26 ? actList[0] : actList[1])?.uuid ?? '', gameStartMillis: at, gameLengthMillis: total * 100_000, queueID: n % 5 === 4 ? 'unrated' : n % 7 === 6 ? 'swiftplay' : 'competitive', isCompleted: true },
    players,
    teams: [{ teamId: 'Blue', won, roundsWon: mine }, { teamId: 'Red', won: !won, roundsWon: theirs }],
    roundResults,
  };
  await write(`matches/${id}.json`, raw);
  ids.push(id);
  if (raw.matchInfo.queueID === 'competitive') rr.push({ id, at, delta: won ? 14 + Math.floor(rand() * 12) : -(10 + Math.floor(rand() * 14)), tier: 15, mapId: map.mapUrl });
}

// Only the archive's summaries are written: the app rebuilds the rest from the stored matches, as it would after losing them.
// A dozen older matches as the community archive would give them: totals only, no stored match behind them.
const lite = Object.fromEntries(Array.from({ length: 12 }, (_, n) => {
  const id = `demo-archive-${n}`;
  const won = rand() < 0.5;
  const rounds = 18 + Math.floor(rand() * 8);
  ids.push(id);
  return [id, {
    id, at: now - (120 + n * 3) * DAY * 1000, mapId: pick(playable).mapUrl, queueId: 'competitive', agentId: pick(agents).uuid, won,
    scoreAlly: won ? 13 : rounds - 13, scoreEnemy: won ? rounds - 13 : 13, kills: 10 + Math.floor(rand() * 16), deaths: 10 + Math.floor(rand() * 10), assists: Math.floor(rand() * 9),
    score: rounds * (150 + Math.floor(rand() * 140)), rounds, damage: rounds * (100 + Math.floor(rand() * 80)), taken: rounds * (110 + Math.floor(rand() * 60)),
    head: 8 + Math.floor(rand() * 10), body: 40, leg: 6, kast: null, v: 4, lite: true, seasonId: actList[2]?.uuid ?? '', tier: 14,
  }];
}));
await write('matches/summaries.json', lite);
await write('matches/index.json', { ids, updatedAt: now });
await write('names.json', knownNames);
// lastSync far in the future keeps the app from trying to reach Riot with no session.
// Riot's season summary covers acts whose matches it no longer serves: two of those, to show that state.
const seasons = Object.fromEntries(actList.slice(0, 4).map((a, i) => [a.uuid, [
  { tier: 15, rr: 62, wins: 23, games: 41, top: 16 }, { tier: 14, rr: 18, wins: 31, games: 66, top: 15 },
  { tier: 17, rr: 44, wins: 58, games: 103, top: 18 }, { tier: 13, rr: 90, wins: 12, games: 30, top: 13 },
][i]]));
await write('stats-sync.json', { lastSync: now + 3650 * DAY * 1000, puuid: ME, name: 'DemoPlayer#DEMO', rank: { tier: 15, rr: 62, wins: 23, games: 41 }, rr, caughtUp: true, seasons });

/* ---------- shop history ---------- */

// A week of daily snapshots as the cron would have saved them, drawn from a small pool so skins
// repeat; the current Night Market and Prime bundle ran for the last few of those days. Written
// after everything else so the shop and matches above seed the same as before.
const pool = [daily[0], ...Array.from({ length: 11 }, () => pick(sellable))];
const earlier = bundles.find(b => b.displayName === 'Reaver') ?? bundles[1];
const HISTORY_DAYS = 7;
// A day's four offers are four different skins.
const draw = (list, n) => {
  const out = new Set();
  while (out.size < n) out.add(pick(list));
  return [...out];
};
// Select, Deluxe, Premium, Exclusive, Ultra: a skin costs the same every time it comes up.
const TIER_PRICE = {
  '12683d76-48d7-84a3-4e09-6985794f0445': 875, '0cebb8be-46d7-c12a-d306-e9907bfc5a25': 1275, '60bca009-4182-7998-dee7-b8a2558dc369': 1775,
  'e046854e-406c-37f4-6607-19a9ba8426fc': 2175, '411e4a55-4e59-7757-41f0-86a53f101bb5': 2475,
};
for (let d = HISTORY_DAYS; d >= 0; d--) {
  const at = now - d * DAY * 1000;
  const left = t => Math.round((t - at) / 1000);
  // Today's is the shop above; the wishlisted daily[0] also came up three days ago.
  const offers = d === 0 ? daily : d === 3 ? [daily[0], ...draw(pool.slice(1), 3)] : draw(pool, 4);
  const primeRuns = d <= 3;
  const sf = {
    FeaturedBundle: primeRuns
      ? { ...storefront.FeaturedBundle, Bundle: { ...storefront.FeaturedBundle.Bundle, DurationRemainingInSeconds: left(now + 6 * DAY * 1000) } }
      : { BundleRemainingDurationInSeconds: 0, Bundle: { ...storefront.FeaturedBundle.Bundle, ID: 'demo-bundle-old', DataAssetID: earlier.uuid, Items: [], DurationRemainingInSeconds: left(now - 3 * DAY * 1000 + 3600_000) } },
    SkinsPanelLayout: {
      SingleItemOffers: offers.map(s => s.levels[0].uuid),
      SingleItemStoreOffers: offers.map(s => offer(s, TIER_PRICE[s.contentTierUuid] ?? 1775)),
      SingleItemOffersRemainingDurationInSeconds: DAY - 3600,
    },
    ...(d <= 2 && { AccessoryStore: { ...storefront.AccessoryStore, AccessoryStoreRemainingDurationInSeconds: left(now + 4 * DAY * 1000) } }),
    ...(d <= 2 && { BonusStore: { ...storefront.BonusStore, BonusStoreRemainingDurationInSeconds: left(now + 9 * DAY * 1000) } }),
  };
  await write(`history/${new Date(at).toISOString().slice(0, 10)}.json`, { fetchedAt: at, nextChangeAt: at + (DAY - 3600) * 1000, storefront: sf, wallet: null });
}
// The app folds the files into shop-history.json; drop an old one so it's rebuilt from these.
await fs.rm(path.join(DATA, 'shop-history.json'), { force: true });

console.log(`Seeded ${DATA}: shop with Night Market, ${ids.length} matches, ${HISTORY_DAYS + 1} days of shop history. For the bundle archive, open /api/bundles?build once (a ~40s wiki crawl).`);
