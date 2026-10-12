import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The deploy this build is, baked into the page and /api/version alike: when they differ, the open
  // app is out of date (components/UpdateWatcher.tsx).
  env: {
    APP_BUILD: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.VERCEL_DEPLOYMENT_ID ?? 'dev',
    // Which app this is, shown in Settings: the canary and the release look the same on the Home Screen.
    APP_CHANNEL: process.env.VERCEL_ENV === 'production' ? 'release' : process.env.VERCEL_GIT_COMMIT_REF ?? 'dev',
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        // Nothing frames this app, so nothing should be able to (clickjacking).
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
      ],
    }];
  },
};

export default nextConfig;
