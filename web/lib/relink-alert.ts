// Tells you, once, when the Riot session has died — so it's a notification on your phone rather
// than a red banner you find days later. Called by the daily cron with what the shop refresh found.
import { readJson, writeJson } from './storage';
import { notify } from './push';

const KEY = 'relink-alert.json';

/** Sends at most one alert per expiry; a working session re-arms it. Returns whether it alerted. */
export async function alertIfSessionExpired(expired: boolean): Promise<boolean> {
  const sent = await readJson<{ at: number }>(KEY).catch(() => null);
  if (!expired) {
    if (sent) await writeJson(KEY, null);
    return false;
  }
  if (sent) return false;
  // Marked first: a push that half-fails must not turn into one alert every day.
  await writeJson(KEY, { at: Date.now() });
  await notify('Riot sign-in expired', 'ValoTracker can no longer reach your account. Run "npm run link" on your computer to sign in again.').catch(() => {});
  return true;
}
