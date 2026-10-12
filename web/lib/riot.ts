// Unofficial Riot client: cookie reauth -> tokens -> storefront/wallet.
// Endpoints verified in the Phase 0 spike (see PLAN.md §0).
import https from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import type { RawStorefront } from './raw-types';

export const CURRENCY = {
  VP: '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741',
  RAD: 'e59aa87c-4cbf-517a-5983-6e81511be9b7',
  KC: '85ca954a-41f2-ce94-9b45-8ca3dd39a00d',
} as const;

const CLIENT_PLATFORM = 'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9';
const REAUTH_URL = 'https://auth.riotgames.com/authorize?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in&client_id=play-valorant-web-prod&response_type=token%20id_token&nonce=1&scope=account%20openid';
export const SHARDS: Record<string, string> = { na: 'na', latam: 'na', br: 'na', eu: 'eu', ap: 'ap', kr: 'kr' };

export class RelinkNeededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RelinkNeededError';
  }
}

export interface Cookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
}

export interface RiotContext {
  accessToken: string;
  entitlements: string;
  clientVersion: string;
  shard: string;
  puuid: string;
}

interface HttpResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function request(url: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string | number>; body?: unknown } = {}): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined) headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...headers };
    const req = https.request(url, { method, headers, timeout: 15_000 }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => (data += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
    });
    req.on('timeout', () => req.destroy(new Error(`Timeout: ${method} ${url}`)));
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function json<T>(res: HttpResponse, what: string): Promise<T> {
  if (res.status !== 200) throw new Error(`${what} failed: HTTP ${res.status} ${res.body.slice(0, 200)}`);
  return JSON.parse(res.body) as T;
}

// Riot rotates ssid/csid/ccid/clid on every reauth; the jar must be updated and persisted.
function applySetCookies(jar: Cookie[], setCookies: string[] = []) {
  for (const sc of setCookies) {
    const [pair, ...attrs] = sc.split(';').map(s => s.trim());
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    const attr = Object.fromEntries(attrs.map(a => {
      const i = a.indexOf('=');
      return i < 0 ? [a.toLowerCase(), ''] : [a.slice(0, i).toLowerCase(), a.slice(i + 1)];
    }));
    const idx = jar.findIndex(c => c.name === name);
    const expired = attr['max-age'] === '0' || (attr.expires && Date.parse(attr.expires) < Date.now());
    if (expired) {
      if (idx >= 0) jar.splice(idx, 1);
      continue;
    }
    const expires = attr['max-age'] ? Date.now() / 1000 + Number(attr['max-age']) : attr.expires ? Date.parse(attr.expires) / 1000 : -1;
    const cookie = { ...(idx >= 0 ? jar[idx] : { domain: attr.domain || 'auth.riotgames.com', path: attr.path || '/' }), name, value, expires };
    if (idx >= 0) jar[idx] = cookie;
    else jar.push(cookie);
  }
}

/** Exchanges the saved cookie jar for fresh tokens. Mutates `jar` with rotated cookies. */
export async function cookieReauth(jar: Cookie[]) {
  const res = await request(REAUTH_URL, {
    headers: {
      'User-Agent': 'ShooterGame/13 Windows/10.0.19043.1.256.64bit',
      Cookie: jar.map(c => `${c.name}=${c.value}`).join('; '),
    },
  });
  applySetCookies(jar, res.headers['set-cookie']);
  const location = res.headers.location ?? '';
  const params = new URLSearchParams(location.split('#')[1] ?? '');
  const accessToken = params.get('access_token');
  const idToken = params.get('id_token');
  if (!accessToken || !idToken) {
    if (res.status === 303 && location.includes('login')) throw new RelinkNeededError('Riot session expired — run `npm run link` to sign in again.');
    throw new Error(`Riot reauth failed: HTTP ${res.status}`);
  }
  return { accessToken, idToken };
}

export async function getEntitlements(accessToken: string) {
  const res = await request('https://entitlements.auth.riotgames.com/api/token/v1', {
    method: 'POST', body: {}, headers: { Authorization: `Bearer ${accessToken}` },
  });
  return (await json<{ entitlements_token: string }>(res, 'Entitlements')).entitlements_token;
}

export function puuidFromToken(accessToken: string): string {
  return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()).sub;
}

export async function getShard(accessToken: string, idToken: string) {
  const res = await request('https://riot-geo.pas.si.riotgames.com/pas/v1/product/valorant', {
    method: 'PUT', body: { id_token: idToken }, headers: { Authorization: `Bearer ${accessToken}` },
  });
  const region = (await json<{ affinities: { live: string } }>(res, 'Region lookup')).affinities.live;
  return { region, shard: SHARDS[region] ?? region };
}

export async function getClientVersion() {
  const res = await request('https://valorant-api.com/v1/version');
  return (await json<{ data: { riotClientVersion: string } }>(res, 'Client version')).data.riotClientVersion;
}

function pdHeaders(ctx: RiotContext) {
  return {
    Authorization: `Bearer ${ctx.accessToken}`,
    'X-Riot-Entitlements-JWT': ctx.entitlements,
    'X-Riot-ClientVersion': ctx.clientVersion,
    'X-Riot-ClientPlatform': CLIENT_PLATFORM,
  };
}

export async function getStorefront(ctx: RiotContext) {
  const res = await request(`https://pd.${ctx.shard}.a.pvp.net/store/v3/storefront/${ctx.puuid}`, {
    method: 'POST', body: {}, headers: pdHeaders(ctx),
  });
  return json<RawStorefront>(res, 'Storefront');
}

/** Riot IDs for a list of players, in whatever order Riot returns them. */
export async function getRiotIds(ctx: RiotContext, puuids: string[]) {
  const res = await request(`https://pd.${ctx.shard}.a.pvp.net/name-service/v2/players`, {
    method: 'PUT', body: puuids, headers: pdHeaders(ctx),
  });
  return json<{ Subject: string; GameName: string; TagLine: string }[]>(res, 'Name service');
}

/** The account's Riot ID, e.g. { gameName: "PlayerName", tagLine: "NA1" }. */
export async function getRiotId(ctx: RiotContext) {
  const [player] = await getRiotIds(ctx, [ctx.puuid]);
  return { gameName: player.GameName, tagLine: player.TagLine };
}

const SKIN_LEVEL_TYPE = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';

/** Skin-level UUIDs the account owns. */
export async function getOwnedSkinLevels(ctx: RiotContext) {
  const res = await request(`https://pd.${ctx.shard}.a.pvp.net/store/v1/entitlements/${ctx.puuid}/${SKIN_LEVEL_TYPE}`, { headers: pdHeaders(ctx) });
  const body = await json<{ Entitlements: { ItemID: string }[] }>(res, 'Entitlements list');
  return body.Entitlements.map(e => e.ItemID);
}

const glz = (ctx: RiotContext & { region?: string }) => `https://glz-${ctx.region ?? ctx.shard}-1.${ctx.shard}.a.pvp.net`;

/** The match a player is in right now, or null when they aren't in one. */
export async function getCurrentGame(ctx: RiotContext & { region?: string }, puuid: string) {
  const res = await request(`${glz(ctx)}/core-game/v1/players/${puuid}`, { headers: pdHeaders(ctx) });
  if (res.status === 404) return null;
  return json<{ Subject: string; MatchID: string }>(res, 'Current game');
}

/** Everyone in a live match: teams, agents, and the map. */
export async function getCurrentMatch(ctx: RiotContext & { region?: string }, matchId: string) {
  const res = await request(`${glz(ctx)}/core-game/v1/matches/${matchId}`, { headers: pdHeaders(ctx) });
  return json<{
    MatchID: string;
    MapID: string;
    ModeID: string;
    ProvisioningFlow: string;
    Players: { Subject: string; TeamID: string; CharacterID: string; PlayerIdentity: { AccountLevel: number; Incognito: boolean } }[];
  }>(res, 'Current match');
}

export async function getWallet(ctx: RiotContext) {
  const res = await request(`https://pd.${ctx.shard}.a.pvp.net/store/v1/wallet/${ctx.puuid}`, { headers: pdHeaders(ctx) });
  return (await json<{ Balances: Record<string, number> }>(res, 'Wallet')).Balances;
}
