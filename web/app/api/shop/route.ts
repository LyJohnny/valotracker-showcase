import { getShop } from '@/lib/shop';
import { RelinkNeededError } from '@/lib/riot';

export async function GET(req: Request) {
  const force = new URL(req.url).searchParams.has('refresh');
  try {
    return Response.json(await getShop({ force }));
  } catch (e) {
    console.error('[shop]', e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e), relinkNeeded: e instanceof RelinkNeededError },
      { status: 502 },
    );
  }
}
