// PNG icons for platforms that won't take SVG.
//   /icons/192, /icons/512      - Android/Chrome install icons (full bleed)
//   /icons/512-maskable         - Android adaptive icon, art inset for circular crops
//   /icons/32                   - Windows/legacy browser favicon
//   /icons/270                  - Windows tile
import { ImageResponse } from 'next/og';
import { Logo } from '@/lib/logo';

const SIZES = new Set([32, 180, 192, 270, 512]);

export async function GET(_req: Request, ctx: RouteContext<'/icons/[spec]'>) {
  const [raw, variant] = (await ctx.params).spec.split('-');
  const size = Number(raw);
  if (!SIZES.has(size)) return new Response('Not found', { status: 404 });
  return new ImageResponse(<Logo size={size} variant={variant === 'maskable' ? 'masked' : 'full'} />, { width: size, height: size });
}
