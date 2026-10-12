// "Double Down" mark: two stacked chevrons. One geometry, three framings:
//   full   - edge-to-edge square (iOS home screen, PNG favicons; iOS applies its own mask)
//   masked - same art at 80% for Android adaptive icons, which crop to a circle/squircle
//   mono   - flat black on transparent for the Safari pinned-tab mask icon
export const BG = '#0f1923';
export const ACCENT = '#ff4655';

// Bounding box 136..376 x 106..406, centred on 256,256 so every crop stays symmetrical.
const CHEVRONS = `
  <path d="M136 106H210L256 214L302 106H376L256 294Z" fill="{TOP}"/>
  <path d="M136 218H210L256 326L302 218H376L256 406Z" fill="{BOTTOM}"/>`;

export function markSvg(variant: 'full' | 'masked' | 'mono' = 'full') {
  if (variant === 'mono') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${CHEVRONS
      .replaceAll('{TOP}', '#000')
      .replaceAll('{BOTTOM}', '#000')}</svg>`;
  }
  const art = CHEVRONS.replace('{TOP}', 'url(#fade)').replace('{BOTTOM}', 'url(#solid)');
  // Android crops toward a circle; 80% keeps the chevron tips inside every mask shape.
  const inner = variant === 'masked'
    ? `<g transform="translate(256 256) scale(0.8) translate(-256 -256)">${art}</g>`
    : art;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="solid" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff5c68"/>
      <stop offset="1" stop-color="#d92133"/>
    </linearGradient>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff4655" stop-opacity=".62"/>
      <stop offset="1" stop-color="#ff4655" stop-opacity=".5"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="${BG}"/>${inner}
</svg>`;
}

export function Logo({ size, variant = 'full' }: { size: number; variant?: 'full' | 'masked' }) {
  const src = `data:image/svg+xml;utf8,${encodeURIComponent(markSvg(variant))}`;
  return (
    <div style={{ width: size, height: size, display: 'flex', background: BG }}>
      <img src={src} width={size} height={size} alt="" />
    </div>
  );
}
