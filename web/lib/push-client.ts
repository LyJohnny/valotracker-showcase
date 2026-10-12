'use client';

// Browser side of web push. iOS only allows this once the app is installed to the home screen.
function toKey(base64: string) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export async function enablePush(): Promise<string> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return 'This browser can\'t do alerts. On iPhone, add ValoTracker to your home screen first.';
  }
  const { enabled, publicKey } = await (await fetch('/api/push')).json();
  if (!enabled || !publicKey) return 'Alerts aren\'t set up on the server yet.';

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'Notifications are blocked — allow them for this site, then try again.';

  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) }));
  const res = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub, test: true }),
  });
  return res.ok ? 'Alerts on for this device — test ping sent.' : 'Could not register this device.';
}

export async function pushState(): Promise<'on' | 'off' | 'blocked' | 'unsupported'> {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}
