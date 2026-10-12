// GET: the public key the browser needs to subscribe, how many devices are registered, alert prefs.
// POST: register this device, fire a test notification, and/or change the prefs ({ dailyShop }).
import type { PushSubscription } from 'web-push';
import { addSubscription, countSubscriptions, notify, pushEnabled, vapidKeys } from '@/lib/push';
import { getAlertPrefs, setAlertPrefs } from '@/lib/shop-alert';

export async function GET() {
  const keys = await vapidKeys();
  return Response.json({
    enabled: await pushEnabled(),
    publicKey: keys?.publicKey ?? null,
    devices: await countSubscriptions(),
    ...(await getAlertPrefs()),
  });
}

export async function POST(req: Request) {
  if (!(await pushEnabled())) return Response.json({ error: 'Push is off in this build' }, { status: 503 });
  const { subscription, test, dailyShop } = (await req.json()) as { subscription?: PushSubscription; test?: boolean; dailyShop?: unknown };
  if (typeof dailyShop === 'boolean') {
    const prefs = await setAlertPrefs({ dailyShop });
    if (!subscription && !test) return Response.json({ ok: true, ...prefs });
  }

  let devices = await countSubscriptions();
  if (subscription?.endpoint) devices = await addSubscription(subscription);
  else if (!test) return Response.json({ error: 'subscription required' }, { status: 400 });

  if (test) {
    const sent = await notify('ValoTracker test', 'Alerts are working. You\'ll get one of these when a starred skin is in your shop.');
    return Response.json({ ok: sent > 0, devices, sent });
  }
  return Response.json({ ok: true, devices });
}
