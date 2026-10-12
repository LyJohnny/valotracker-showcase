// Every bundle Riot has ever sold. The crawl behind it takes ~40s, so the daily cron
// rebuilds it and this route only ever serves what's in storage.
import { linkSkins, readArchive, refreshArchive, type BundleArchive } from '@/lib/bundles';
import { getCatalog } from '@/lib/catalog';

export const maxDuration = 60;

// Skins are joined on the way out rather than stored: new skins show up without a re-crawl.
async function withSkins(archive: BundleArchive): Promise<BundleArchive> {
  const themes = await getCatalog().then(c => c.themes()).catch(() => []);
  return { ...archive, records: linkSkins(archive.records, themes) };
}

export async function GET(req: Request) {
  const archive = await readArchive();
  if (archive) return Response.json(await withSkins(archive), { headers: { 'Cache-Control': 'private, max-age=3600' } });

  // Nothing stored yet (first ever visit): build it once, on demand.
  if (new URL(req.url).searchParams.has('build')) {
    try {
      return Response.json(await withSkins(await refreshArchive()));
    } catch (e) {
      console.error('[bundles]', e);
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
    }
  }
  return Response.json({ error: 'Bundle archive is still being built — try again shortly.' }, { status: 503 });
}
