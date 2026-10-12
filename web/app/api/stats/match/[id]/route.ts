// One match: both scoreboards and the round-by-round score, for the match sheet.
// ?as=<puuid> shows it from that player's side, for matches opened from their profile.
import { getMatch } from '@/lib/stats';
import { RelinkNeededError } from '@/lib/riot';
import { isPuuid } from '@/lib/profile';

export const maxDuration = 30;

export async function GET(req: Request, ctx: RouteContext<'/api/stats/match/[id]'>) {
  const as = new URL(req.url).searchParams.get('as');
  const { id } = await ctx.params;
  // The id becomes a storage key and part of a Riot URL.
  if (!/^[\w-]{1,64}$/.test(id)) return Response.json({ error: 'Not a match id' }, { status: 400 });
  try {
    return Response.json(await getMatch(id, as && isPuuid(as) ? as.toLowerCase() : undefined));
  } catch (e) {
    console.error('[stats/match]', e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError },
      { status: 502 },
    );
  }
}
