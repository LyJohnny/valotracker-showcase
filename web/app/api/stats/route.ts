// Rank, RR history and match stats — for the linked account, or ?puuid= for anyone else.
// ?queue= and ?act= narrow it; both fall back to a sensible default when absent or unknown.
import { getStats } from '@/lib/stats';
import { RelinkNeededError } from '@/lib/riot';
import { isPuuid } from '@/lib/profile';

// A cold sync pulls up to ten match details from Riot, one at a time.
export const maxDuration = 30;

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  try {
    const puuid = params.get('puuid');
    if (puuid && !isPuuid(puuid)) return Response.json({ error: 'Not a player id' }, { status: 400 });
    return Response.json(await getStats(params.has('refresh'), {
      queue: params.get('queue') ?? undefined,
      act: params.get('act') ?? undefined,
      who: puuid ? { puuid: puuid.toLowerCase(), region: params.get('region') ?? undefined } : undefined,
    }));
  } catch (e) {
    console.error('[stats]', e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError },
      { status: 502 },
    );
  }
}
