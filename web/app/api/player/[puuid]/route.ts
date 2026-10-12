// Another player's rank, recent ranked results and live match. ?region= for players on another shard.
import { getPlayerProfile, PlayerLookupError } from '@/lib/profile';
import { RelinkNeededError } from '@/lib/riot';

export const maxDuration = 30;

export async function GET(req: Request, ctx: RouteContext<'/api/player/[puuid]'>) {
  const region = new URL(req.url).searchParams.get('region') ?? undefined;
  try {
    return Response.json(await getPlayerProfile((await ctx.params).puuid, region));
  } catch (e) {
    if (!(e instanceof PlayerLookupError)) console.error('[player]', e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError },
      { status: e instanceof PlayerLookupError ? e.status : 502 },
    );
  }
}
