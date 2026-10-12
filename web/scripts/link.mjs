// `npm run link`: sign in to Riot in Chrome once; saves the auth cookie jar to .data/session.json.
// Your password is typed into Riot's own page — only the resulting session cookies are stored.
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';

const AUTH_URL = 'https://auth.riotgames.com/authorize?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in&client_id=play-valorant-web-prod&response_type=token%20id_token&nonce=1&scope=account%20openid';

const browser = await chromium.launch({
  channel: 'chrome',
  headless: false,
  args: ['--disable-blink-features=AutomationControlled'],
  ignoreDefaultArgs: ['--enable-automation'],
});
const context = await browser.newContext({ viewport: null });
const page = await context.newPage();
await page.goto(AUTH_URL);
console.log('Sign in to Riot in the Chrome window (waiting up to 5 minutes)...');

try {
  await page.waitForURL(u => u.href.includes('access_token='), { timeout: 5 * 60_000 });
} catch {
  console.error('Timed out waiting for sign-in.');
  await browser.close();
  process.exit(1);
}

const cookies = await context.cookies('https://auth.riotgames.com');
await browser.close();
if (!cookies.some(c => c.name === 'ssid')) {
  console.error('Sign-in finished but no ssid cookie was captured — try again.');
  process.exit(1);
}

// Deployed app (VSHOP_URL + VSHOP_PASSPHRASE in .env.local): hand the cookies to the cloud only.
// Two copies refreshing the same Riot session would fight over the rotating cookies.
const { VSHOP_URL, VSHOP_PASSPHRASE } = process.env;
if (VSHOP_URL && VSHOP_PASSPHRASE) {
  const res = await fetch(new URL('/api/session', VSHOP_URL), {
    method: 'POST',
    headers: { Authorization: `Bearer ${VSHOP_PASSPHRASE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) {
    console.error(`Upload to ${VSHOP_URL} failed (HTTP ${res.status}):`, body.error ?? body.problem ?? body);
    process.exit(1);
  }
  console.log(`Linked ${VSHOP_URL} — shop refreshed.`);
} else {
  await mkdir(new URL('../.data/', import.meta.url), { recursive: true });
  const session = { linkedAt: new Date().toISOString(), lastRefresh: null, cookies };
  await writeFile(new URL('../.data/session.json', import.meta.url), JSON.stringify(session, null, 2));
  console.log('Linked. Open the app and hit refresh.');
}
