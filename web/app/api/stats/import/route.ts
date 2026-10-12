// Imports the next stretch of the match history (see importHistory). The Stats tab calls it
// repeatedly while its import is running; the daily cron does a stretch too.
import { importHistory } from '@/lib/stats';
import { RelinkNeededError } from '@/lib/riot';

export const maxDuration = 60;
// Leaves room under maxDuration for the storage writes at the end.
const BUDGET = 40_000;

export async function POST() {
  try {
    return Response.json(await importHistory(BUDGET));
  } catch (e) {
    console.error('[stats/import]', e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError },
      { status: 502 },
    );
  }
}
