// iOS ignores the manifest's background_color for a Home Screen app and paints white until the page's
// first frame, a white flash on every cold launch. apple-touch-startup-image is the only thing it
// honours, and only for an exact screen size. Plain background, no logo: iOS crossfades the image into
// an empty web view before the page paints, so a logo in it would vanish for a moment and come back.
// Read at install: a Home Screen app picks up a change only once it's deleted and added again.
const SCREENS: [w: number, h: number, dpr: number][] = [
  [440, 956, 3], // 16/17 Pro Max
  [402, 874, 3], // 16/17 Pro, 17
  [420, 912, 3], // Air
  [430, 932, 3], // 14 Pro Max, 15 Plus/Pro Max, 16 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [428, 926, 3], // 12/13 Pro Max, 14 Plus
  [390, 844, 3], // 12, 13, 14
  [375, 812, 3], // X, XS, 11 Pro, 12/13 mini
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [375, 667, 2], // SE, 8
];

export const STARTUP_IMAGES = SCREENS.map(([w, h, dpr]) => ({
  url: `/splash/${w * dpr}x${h * dpr}`,
  media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)`,
}));

export const STARTUP_SIZES = new Set(SCREENS.map(([w, h, dpr]) => `${w * dpr}x${h * dpr}`));
