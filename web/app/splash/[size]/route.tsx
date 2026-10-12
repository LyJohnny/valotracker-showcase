// Solid launch-colour PNGs for iOS's apple-touch-startup-image (lib/startup-images.ts).
import { ImageResponse } from 'next/og';
import { BG } from '@/lib/logo';
import { STARTUP_SIZES } from '@/lib/startup-images';

export async function GET(_req: Request, ctx: RouteContext<'/splash/[size]'>) {
  const size = (await ctx.params).size;
  if (!STARTUP_SIZES.has(size)) return new Response('Not found', { status: 404 });
  const [width, height] = size.split('x').map(Number);
  return new ImageResponse(<div style={{ width, height, display: 'flex', background: BG }} />, {
    width,
    height,
    headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
}
