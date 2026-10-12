// Riot chat (XMPP) from the server — the same service Riot Mobile uses, so friends and
// their live status are reachable without the PC client. One short-lived connection per
// request: open, read the roster, collect presences for a moment, disconnect.
import tls from 'node:tls';
import https from 'node:https';

export interface Friend {
  puuid: string;
  name: string;
  tag: string;
  note?: string;
}

export interface Presence {
  puuid: string;
  /** Raw Valorant presence payload, decoded. Field names vary between client versions. */
  data: Record<string, unknown>;
  resource: string;
}

export interface SocialSnapshot {
  friends: Friend[];
  presences: Presence[];
  /** Timings and raw samples, only when debug is on. */
  debug?: Record<string, unknown>;
}

interface Ctx {
  accessToken: string;
  entitlements: string;
  region: string;
  clientVersion: string;
}

function get(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'GET', headers, timeout: 10_000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('timeout', () => req.destroy(new Error(`Timeout: ${url}`)));
    req.on('error', reject);
    req.end();
  });
}

/** Chat affinity comes from a PAS token, not the account region. */
async function chatAffinity(accessToken: string) {
  const res = await get('https://riot-geo.pas.si.riotgames.com/pas/v1/service/chat', { Authorization: `Bearer ${accessToken}` });
  if (res.status !== 200) throw new Error(`PAS token failed: HTTP ${res.status}`);
  const pas = res.body.trim();
  const claims = JSON.parse(Buffer.from(pas.split('.')[1], 'base64url').toString());
  return { pas, affinity: claims.affinity as string };
}

async function chatHost(ctx: Ctx, affinity: string) {
  const url = `https://clientconfig.rpg.riotgames.com/api/v1/config/player?os=windows&region=${ctx.region.toUpperCase()}&app=Riot%20Client&version=${encodeURIComponent(ctx.clientVersion)}&patchline=KeystoneFoundationLiveWin`;
  const res = await get(url, {
    Authorization: `Bearer ${ctx.accessToken}`,
    'X-Riot-Entitlements-JWT': ctx.entitlements,
  });
  if (res.status !== 200) throw new Error(`Client config failed: HTTP ${res.status}`);
  const config = JSON.parse(res.body) as Record<string, unknown>;
  const affinities = (config['chat.affinities'] ?? {}) as Record<string, string>;
  const host = affinities[affinity];
  if (!host) throw new Error(`No chat host for affinity ${affinity}`);
  const port = Number(config['chat.port'] ?? 5223);
  const domain = ((config['chat.affinity_domains'] ?? {}) as Record<string, string>)[affinity] ?? affinity;
  return { host, port, domain };
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Roster items carry the Riot ID in a nested <id> element. */
function parseRoster(xml: string): Friend[] {
  const friends: Friend[] = [];
  for (const item of xml.match(/<item\b[\s\S]*?<\/item>/g) ?? []) {
    const jid = /jid=["']([^"']+)["']/.exec(item)?.[1];
    if (!jid) continue;
    const puuid = jid.split('@')[0];
    const id = /<id\b[^>]*>/.exec(item)?.[0] ?? '';
    const name = /name=["']([^"']*)["']/.exec(id)?.[1] ?? /name=["']([^"']*)["']/.exec(item)?.[1] ?? '';
    const tag = /tagline=["']([^"']*)["']/.exec(id)?.[1] ?? '';
    const note = /<note[^>]*>([\s\S]*?)<\/note>/.exec(item)?.[1];
    friends.push({ puuid, name, tag, note: note || undefined });
  }
  return friends;
}

function parsePresences(xml: string): Presence[] {
  const out: Presence[] = [];
  for (const stanza of xml.match(/<presence\b[\s\S]*?<\/presence>/g) ?? []) {
    const from = /from=["']([^"']+)["']/.exec(stanza)?.[1] ?? '';
    const payload = /<valorant>[\s\S]*?<p>([\s\S]*?)<\/p>/.exec(stanza)?.[1];
    if (!from || !payload) continue;
    try {
      out.push({
        puuid: from.split('@')[0],
        resource: from.split('/')[1] ?? '',
        data: JSON.parse(Buffer.from(payload, 'base64').toString()) as Record<string, unknown>,
      });
    } catch {
      // A presence we can't decode is not worth failing the whole snapshot over.
    }
  }
  return out;
}

/**
 * Connects to Riot chat, reads the friends list and their current presences.
 * `announce: false` skips broadcasting our own presence — friends' states then come
 * only from the roster's last_state, which keeps us invisible.
 */
export async function fetchSocial(ctx: Ctx, { announce = true, listenMs = 2500, debug = false } = {}): Promise<SocialSnapshot> {
  const started = Date.now();
  const { pas, affinity } = await chatAffinity(ctx.accessToken);
  const { host, port, domain } = await chatHost(ctx, affinity);
  const tokensAt = Date.now();

  return new Promise<SocialSnapshot>((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host }, () => send(`<?xml version="1.0"?><stream:stream to="${domain}.pvp.net" version="1.0" xmlns:stream="http://etherx.jabber.org/streams">`));
    let buffer = '';
    let stage: 'stream' | 'auth' | 'restart' | 'bind' | 'session' | 'roster' | 'collect' = 'stream';
    const byPuuid = new Map<string, Friend>();
    const latest = new Map<string, Presence>();
    const log: string[] = [];
    let connectedAt = 0;
    let rosterAt = 0;

    const send = (xml: string) => {
      if (debug) log.push(`> ${xml.slice(0, 120)}`);
      socket.write(xml);
    };

    // Drain whole presence stanzas as they arrive; the newest state per player wins.
    const collect = () => {
      const end = buffer.lastIndexOf('</presence>');
      if (end < 0) return;
      const done = buffer.slice(0, end + 11);
      buffer = buffer.slice(end + 11);
      for (const presence of parsePresences(done)) latest.set(presence.puuid, presence);
    };

    const finish = () => {
      socket.destroy();
      resolve({
        friends: [...byPuuid.values()].sort((a, b) => a.name.localeCompare(b.name)),
        presences: [...latest.values()],
        debug: debug
          ? {
              affinity, host, port, domain,
              msToTokens: tokensAt - started,
              msToConnected: connectedAt && connectedAt - started,
              msToRoster: rosterAt && rosterAt - started,
              msTotal: Date.now() - started,
              announce,
              stanzaLog: log,
            }
          : undefined,
      });
    };

    const timer = setTimeout(finish, listenMs + 12_000);
    socket.setTimeout(15_000, () => {
      clearTimeout(timer);
      socket.destroy();
      reject(new Error('Chat connection timed out'));
    });
    socket.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });

    socket.on('data', chunk => {
      buffer += chunk.toString();
      if (debug && log.length < 40) log.push(`< ${chunk.toString().slice(0, 160)}`);

      if (stage === 'stream' && buffer.includes('<stream:features')) {
        stage = 'auth';
        buffer = '';
        send(`<auth mechanism="X-Riot-RSO-PAS" xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><rso_token>${escapeXml(ctx.accessToken)}</rso_token><pas_token>${escapeXml(pas)}</pas_token></auth>`);
        return;
      }
      if (stage === 'auth') {
        if (buffer.includes('<failure')) {
          clearTimeout(timer);
          socket.destroy();
          reject(new Error(`Chat auth rejected: ${buffer.slice(0, 200)}`));
          return;
        }
        if (!buffer.includes('<success')) return;
        stage = 'restart';
        buffer = '';
        send(`<?xml version="1.0"?><stream:stream to="${domain}.pvp.net" version="1.0" xmlns:stream="http://etherx.jabber.org/streams">`);
        return;
      }
      if (stage === 'restart' && buffer.includes('<stream:features')) {
        stage = 'bind';
        buffer = '';
        send('<iq id="_xmpp_bind1" type="set"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"></bind></iq>');
        return;
      }
      if (stage === 'bind' && buffer.includes('_xmpp_bind1')) {
        stage = 'session';
        buffer = '';
        connectedAt = Date.now();
        send('<iq id="_xmpp_session1" type="set"><session xmlns="urn:ietf:params:xml:ns:xmpp-session"/></iq>');
        send(`<iq id="vshop_entitlements" type="set"><entitlements xmlns="urn:riotgames:entitlements"><token xmlns="">${escapeXml(ctx.entitlements)}</token></entitlements></iq>`);
        send('<iq type="get" id="vshop_roster"><query xmlns="jabber:iq:riotgames:roster" last_state="true"/></iq>');
        stage = 'roster';
        return;
      }
      // Riot splits big stanzas across packets, so wait for the roster's closing tag
      // before parsing — otherwise half the friends list goes missing.
      if (stage === 'roster' && buffer.includes('vshop_roster') && buffer.includes('</query>')) {
        for (const friend of parseRoster(buffer)) byPuuid.set(friend.puuid, friend);
        rosterAt = Date.now();
        collect();
        stage = 'collect';
        // Announcing is what makes the server push friends' presences. As "away" and with no game in
        // it, so friends see Away rather than Online, and never a Valorant state.
        if (announce) send('<presence><show>away</show></presence>');
        setTimeout(() => {
          collect();
          clearTimeout(timer);
          finish();
        }, listenMs);
        return;
      }
      if (stage === 'collect') collect();
    });
  });
}
