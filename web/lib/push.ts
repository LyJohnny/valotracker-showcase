// Web push: alerts about the shop (starred skins, and the daily summary when it's on).
// Needs VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY; without them the app just hides the bell.
import webpush, { type PushSubscription } from 'web-push';
import { readJson, readSecret, writeJson } from './storage';
import type { AlertSent } from './shop-alert';

const SUBS_KEY = 'push-subs.json';
const SENT_KEY = 'push-sent.json';
const KEYS_KEY = 'push-keys.json';
const LOG_KEY = 'push-log.json';
const LOG_MAX = 60;

// High urgency: Apple treats a normal-urgency web push as power-considerate, free to delay or batch it
// (low power, overnight), which showed as shop pings arriving some days and not others. A shop ping is
// stale by the next reset, so it isn't kept for weeks either.
const SEND_OPTIONS = { urgency: 'high' as const, TTL: 12 * 3600 };

/** What the push service answered for one send, kept so a missed day can be looked into later. */
interface PushLogEntry { at: string; title: string; results: { device: number; status: number | string }[] }

interface Vapid { publicKey: string; privateKey: string }
let cached: Vapid | null = null;

/** VAPID keys come from env, or from encrypted storage when env vars aren't available. */
export async function vapidKeys(): Promise<Vapid | null> {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  cached ??= await readSecret<Vapid>(KEYS_KEY);
  return cached;
}

// A preview build (the canary app) shares the production database, subscriptions included: one
// registered there would get every alert twice, so push is the production app's alone.
const isPreview = () => process.env.VERCEL_ENV === 'preview';

export async function pushEnabled() {
  return !isPreview() && Boolean(await vapidKeys());
}

/** Push services reject a VAPID subject that isn't a real https URL or mailto address. */
function subject() {
  if (process.env.VSHOP_PUSH_SUBJECT) return process.env.VSHOP_PUSH_SUBJECT;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : 'https://example.com';
}

async function configure() {
  if (isPreview()) return false;
  const keys = await vapidKeys();
  if (!keys) return false;
  webpush.setVapidDetails(subject(), keys.publicKey, keys.privateKey);
  return true;
}

export async function countSubscriptions() {
  return ((await readJson<PushSubscription[]>(SUBS_KEY)) ?? []).length;
}

export async function addSubscription(sub: PushSubscription) {
  const subs = (await readJson<PushSubscription[]>(SUBS_KEY)) ?? [];
  if (!subs.some(s => s.endpoint === sub.endpoint)) {
    subs.push(sub);
    await writeJson(SUBS_KEY, subs);
  }
  return subs.length;
}

/** Sends to every registered device, dropping subscriptions the push service has expired. */
export async function notify(title: string, body: string) {
  if (!(await configure())) return 0;
  const subs = (await readJson<PushSubscription[]>(SUBS_KEY)) ?? [];
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title, body });
  const alive: PushSubscription[] = [];
  const results: PushLogEntry['results'] = [];
  let sent = 0;
  let n = 0;
  for (const sub of subs) {
    try {
      const res = await webpush.sendNotification(sub, payload, SEND_OPTIONS);
      results.push({ device: n, status: res.statusCode });
      alive.push(sub);
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      results.push({ device: n, status: status ?? String(e).slice(0, 120) });
      if (status !== 404 && status !== 410) alive.push(sub); // keep unless the endpoint is gone
      console.error('[push]', status ?? e, (e as { body?: string }).body ?? '');
    }
    n++;
  }
  if (alive.length !== subs.length) await writeJson(SUBS_KEY, alive);
  // Vercel keeps logs an hour; this keeps the last couple of months of answers. A failed write must
  // not turn a delivered push into an error.
  const log = (await readJson<PushLogEntry[]>(LOG_KEY).catch(() => null)) ?? [];
  log.push({ at: new Date().toISOString(), title, results });
  await writeJson(LOG_KEY, log.slice(-LOG_MAX)).catch(e => console.error('[push-log]', e));
  return sent;
}

/** What was last alerted: one alert per shop rotation, even if the cron runs again. */
export async function lastNotified() {
  return readJson<AlertSent>(SENT_KEY);
}

export async function markNotified(sent: AlertSent) {
  await writeJson(SENT_KEY, sent);
}
