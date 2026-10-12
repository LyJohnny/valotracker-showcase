// Which build is deployed. The app compares it with the build it was loaded from (both baked in as
// APP_BUILD, see next.config.ts) to notice a deploy: an installed app resumes from memory and would
// otherwise keep running the old code until it's closed for good.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ build: process.env.APP_BUILD }, { headers: { 'Cache-Control': 'no-store' } });
}
