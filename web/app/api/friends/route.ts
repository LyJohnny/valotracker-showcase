// Friends and what they're doing, read from Riot chat the way Riot Mobile does.
// ?raw=1 returns the unprocessed roster/presences, ?debug=1 adds timings and stanzas,
// ?live=<puuid> also pulls the full live match for that player.
import { riotContext } from '@/lib/shop';
import { fetchSocial } from '@/lib/xmpp';
import { getFriends } from '@/lib/social';
import { getCurrentGame, getCurrentMatch } from '@/lib/riot';

export const maxDuration = 30;

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const debug = params.has('debug');
  const live = params.get('live');

  try {
    if (params.has('raw') || debug) {
      const ctx = await riotContext();
      const announce = params.get('announce') !== '0';
      const social = await fetchSocial(ctx, { announce, debug, listenMs: announce ? 3000 : 500 });
      let liveMatch = null;
      if (live) {
        const game = await getCurrentGame(ctx, live).catch(e => ({ error: String(e) }));
        liveMatch = game && 'MatchID' in game
          ? { game, match: await getCurrentMatch(ctx, game.MatchID).catch(e => ({ error: String(e) })) }
          : game;
      }
      return Response.json({ ...social, liveMatch });
    }

    return Response.json(await getFriends());
  } catch (e) {
    console.error('[friends]', e);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
