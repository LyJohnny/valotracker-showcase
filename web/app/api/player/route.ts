// Player search by Riot ID. GET says whether anyone-search is set up (or, with ?q=, suggests players
// from stored matches); POST { riotId } resolves one.
import { lookupEnabled, lookupPlayer, PlayerLookupError } from '@/lib/profile';
import { searchKnownPlayers } from '@/lib/stats';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get('q');
  // ?q= suggests players from stored matches; without it, just says whether anyone-search is set up.
  if (q !== null) return Response.json({ players: await searchKnownPlayers(q.slice(0, 40)).catch(() => []) });
  return Response.json({ lookup: lookupEnabled() });
}

export async function POST(req: Request) {
  const { riotId } = (await req.json().catch(() => ({}))) as { riotId?: unknown };
  try {
    return Response.json(await lookupPlayer(typeof riotId === 'string' ? riotId : ''));
  } catch (e) {
    if (!(e instanceof PlayerLookupError)) console.error('[player/lookup]', e);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: e instanceof PlayerLookupError ? e.status : 502 });
  }
}
