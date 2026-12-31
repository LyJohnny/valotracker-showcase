# ValoTracker

A Valorant companion app I built in my spare time: my daily store, match stats and skin collection in one web app I can install on my phone, with an alert when the shop resets.

It signs in to one Riot account, the owner's, so there's no shared version to sign up for. You can try it with demo data or run your own copy.

![Desktop: the Store](docs/desktop-store.png)

| Phone: Store, Stats and Skins | Desktop: Stats |
|---|---|
| ![Phone layout: Store, Stats and Skins](docs/screenshots.png) | ![Desktop: Stats](docs/desktop-stats.png) |

## What it does

- **Store.** Daily offers, bundles, Night Market and accessories, with a countdown to the reset. Keeps a history of past shops and an archive of past bundles.
- **Skins.** Every skin, weapon by weapon, with the ones you own marked. Star a skin to wishlist it.
- **Stats.** Rank and RR trend, K/D, headshot %, clutches and more, per act and playlist, with full scoreboards and round timelines.
- **Friends.** Who's online, plus profiles and recent games.
- **Alerts.** A notification when a wishlisted skin is in your shop, or a daily summary of what reset.

## Try the demo

Needs Node 22.13 or later. No Riot account needed; the data is made up.

```bash
git clone https://github.com/LyJohnny/valotracker-showcase.git
cd valotracker-showcase/web
npm install
node scripts/seed-demo.mjs
npm run dev
```

Then open http://localhost:3000.

## Run your own copy

[SETUP.md](SETUP.md) covers using your own Riot account on your computer, then putting it online so you can install it on your phone. It's written so you can hand it to an AI coding agent, or follow it yourself.

## Tech stack

Next.js, React and TypeScript, installable as a PWA with offline support and web push. Hosted on Vercel, with Supabase (Postgres) for storage. Tested with Vitest.

## How I built it

I built ValoTracker with Claude Code as my coding agent.

## Disclaimer

ValoTracker is a personal, non-commercial project. It isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

It uses Riot's unofficial client endpoints with the user's own login session, the same way other open-source store checkers do. Use it only with your own account and at your own risk. Game art comes from [valorant-api.com](https://valorant-api.com).

## License

[MIT](LICENSE)
