# ValoTracker

A personal Valorant companion app: my daily store, match stats and skin collection in one installable web app, with a push notification the minute the shop resets.

I built it for myself, so it signs in to **one Riot account, the owner's**. This repo shows how it works and how to run your own copy; there's no shared hosted version to sign up for.

![Desktop: the Store](docs/desktop-store.png)

![Desktop: Stats](docs/desktop-stats.png)

![Phone layout: Store, Stats and Collection](docs/screenshots.png)

## What it does

| Screen | Highlights |
|---|---|
| **Store** | Daily offers, featured bundles, Night Market and the Accessories tab, with the wallet and a reset countdown in local time. An archive of every bundle ever released, and a shop history that counts how often each skin has come up. |
| **Skins** | All ~1,400 skins, weapon by weapon like the in-game collection. Owned skins are detected from the account; star any skin to wishlist it. |
| **Stats** | Rank and RR trend, K/D, HS%, KAST, first bloods, clutches and a dozen more, per act and playlist. Full scoreboards, round-by-round timelines, and an "MMR & Coach" view that estimates hidden MMR from RR gains. |
| **Friends** | Live friend status from Riot's chat service, profiles and recent games. |
| **Alerts** | A push when a wishlisted skin is in the shop, or an optional daily summary of everything that reset: daily offers, a Night Market opening, a new bundle, a new Accessories week. |

## How it's built

- **Next.js 16** (App Router, TypeScript), installable as a **PWA**: offline support, a service-worker image cache, web push, an animated cold-launch splash, swipe between tabs, and updates that reach an already-open app without reinstalling.
- **Vercel** hosts the app; **Supabase** stores everything as key/value JSON behind two `SECURITY DEFINER` functions, so the public API key alone can read nothing.
- **Riot sign-in without a password:** a local script opens Riot's own login page, captures the session cookies and uploads them, AES-256-GCM encrypted at rest. The server swaps them for short-lived tokens and persists the cookies Riot rotates on every refresh.
- **On-time alerts:** Vercel's free cron fires anywhere within its hour, so Supabase `pg_cron` calls a lightweight endpoint at 00:01 UTC instead, with a retry. It sends exactly one push per daily rotation, however often it runs.
- **Stats history beyond Riot's window:** Riot only serves recent matches, so every match is stored as it's seen, slimmed at ingest, with versioned summaries that rebuild themselves when a new stat is added.
- **280+ unit tests** (Vitest) against a fake Riot API.

## Run it locally (demo data, no Riot account needed)

Needs Node 22+.

```bash
git clone https://github.com/LyJohnny/valotracker-showcase.git
cd valotracker-showcase/web
npm install
node scripts/seed-demo.mjs   # fills .data/ with an invented account: a shop, 40+ matches, shop history
npm run dev                  # http://localhost:3000
npm test                     # the test suite
```

With no Supabase variables set, the app stores data in `web/.data/` and the login gate is off.

Using an AI coding agent? Hand it [SETUP.md](SETUP.md): the same steps, written for the agent, with the rules it should follow.

## Run it with your own account

1. **Locally:** `npm run link` opens Riot's sign-in in Chrome and saves the session to `.data/`. Then `npm run dev`, and the app shows your real store.
2. **Deployed, to install it on your phone:**
   - **Supabase:** create a project, run `supabase/migration.sql`, and register a database secret as described at the top of that file. Optionally run `supabase/cron.sql` (with your app's URL) for alerts on the minute.
   - **Vercel:** new project with root `web/`. Set these environment variables: `APP_PASSPHRASE` (the app's login), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `VSHOP_DB_SECRET`, `VSHOP_ENCRYPTION_KEY` (32 random bytes, base64), `CRON_SECRET`, plus `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` for push.
   - Put `VSHOP_URL=https://<your-app>.vercel.app` and `VSHOP_PASSPHRASE=<same passphrase>` in `web/.env.local`, then run `npm run link`; the session goes to your deployment instead of `.data/`.

Always set `APP_PASSPHRASE` on a deployment: a deployed copy without one answers 503 rather than run unprotected.

## Disclaimer

ValoTracker is a personal, non-commercial project. It isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

It uses Riot's unofficial client endpoints with the user's own login session, the same way other open-source store checkers do. Use it only with your own account and at your own risk. Game art comes from [valorant-api.com](https://valorant-api.com).

## License

[MIT](LICENSE)
