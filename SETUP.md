# Setting up ValoTracker with an AI coding agent

Hand this file to your coding agent (Claude Code, Codex, Cursor, …) with a message like
*"Set up ValoTracker on my machine using SETUP.md."* It's written for the agent; the human steps are marked **[you]**.

## Rules for the agent

- Work only inside this repo. Don't install anything globally beyond what a step names.
- Never commit, print or paste secrets: `web/.env.local`, `web/.data/`, and any key or passphrase. They're already gitignored; keep it that way.
- The Riot sign-in is done by the human in Riot's own page. Never ask for, type or store their Riot password.
- Use only the human's own Riot account. One account per copy of the app.
- Ask before anything that costs money or leaves the machine: creating a Supabase or Vercel project, deploying, running SQL on a remote database.
- Stop at the end of each stage and tell the human what works and how to see it.

## Stage 1: demo (no Riot account, ~3 minutes)

Needs Node 22.13 or newer (`node -v`).

```bash
cd web
npm install
node scripts/seed-demo.mjs
npm test
npm run dev
```

Check: `npm test` passes, and http://localhost:3000 shows a store, stats and skins for "DemoPlayer#DEMO".
Data lives in `web/.data/`; with no `APP_PASSPHRASE` set there's no login screen.

A red "Issues" badge in the corner during `npm run dev` is a known harmless hydration warning from the
launch splash. The app works.

## Stage 2: your own account, on this computer

Needs Google Chrome installed (the sign-in script drives it).

1. Stop the dev server. Delete `web/.data/` so the demo data doesn't mix with real data.
2. Run `npm run link` in `web/`. A Chrome window opens on Riot's sign-in page.
3. **[you]** Sign in there (5-minute limit). The window closes by itself.
4. Run `npm run dev` and open http://localhost:3000.

Check: the Store shows today's real shop and wallet. If the sign-in script says no `ssid` cookie was
captured, run it again.

When the app says the Riot sign-in expired, run `npm run link` again.

## Stage 3 (optional): deploy, to install it on your phone

Only with the human's go-ahead. Uses free tiers of Supabase and Vercel.

1. **[you]** Create a Supabase project. In its SQL editor run `supabase/migration.sql`, then the
   `insert into private.vshop_config …` line from the top of that file with a random secret (this
   becomes `VSHOP_DB_SECRET`).
2. **[you]** Create a Vercel project from this repo with root directory `web/`. Set:

   | Variable | Value |
   |---|---|
   | `APP_PASSPHRASE` | The app's login password. Required: without it a deployment answers 503. |
   | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | From the Supabase project's API settings. |
   | `VSHOP_DB_SECRET` | The secret from step 1. |
   | `VSHOP_ENCRYPTION_KEY` | `openssl rand -base64 32` |
   | `CRON_SECRET` | Any random string. |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Optional, for push: `npx web-push generate-vapid-keys` |
   | `HENRIK_API_KEY` | Optional, enables searching other players by name#tag. |

3. In `web/.env.local` put `VSHOP_URL=https://<your-app>.vercel.app` and
   `VSHOP_PASSPHRASE=<the APP_PASSPHRASE>`, then run `npm run link` again. The session now goes to the
   deployment instead of `.data/`. Don't keep using a local copy with the same session: both refreshing
   it would fight over Riot's rotating cookies.
4. Optional, for alerts right at the shop reset: replace `YOUR-APP` in `supabase/cron.sql` with the
   app's address and run it in Supabase.
5. **[you]** Open the app on your phone, sign in with the passphrase, and use Share → Add to Home Screen.

Check: the deployed app shows your store after signing in, and Settings can send a test notification
if VAPID keys are set.
