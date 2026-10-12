import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ValoTracker — Valorant Store',
    short_name: 'ValoTracker',
    // A fixed id keeps this the same installed app if start_url ever changes.
    id: '/',
    start_url: '/',
    display: 'standalone',
    categories: ['games', 'utilities'],
    // Long-press the icon to jump straight to a tab.
    shortcuts: [
      { name: 'Store', url: '/?tab=store', icons: [{ src: '/icons/192', sizes: '192x192' }] },
      { name: 'Stats', url: '/?tab=stats', icons: [{ src: '/icons/192', sizes: '192x192' }] },
      { name: 'Friends', url: '/?tab=friends', icons: [{ src: '/icons/192', sizes: '192x192' }] },
    ],
    background_color: '#0f1923',
    theme_color: '#0f1923',
    icons: [
      // "any" keeps the full-bleed art; "maskable" is inset so Android's circle crop can't clip it.
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/512-maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
