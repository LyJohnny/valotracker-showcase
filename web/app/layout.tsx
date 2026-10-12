import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import "./globals.css";
import "./store.css";
import "./collection.css";
import "./settings.css";
import "./archive.css";
import "./friends.css";
import "./stats.css";
import { PrebootHead, PrebootSplash } from "@/components/Preboot";
import { STARTUP_IMAGES } from "@/lib/startup-images";
import { BG } from "@/lib/logo";

const body = Barlow({ variable: "--font-body", subsets: ["latin"], weight: ["400", "600"] });
const display = Barlow_Condensed({ variable: "--font-display", subsets: ["latin"], weight: ["600", "700"] });

export const metadata: Metadata = {
  title: "ValoTracker",
  description: "My daily Valorant store",
  // "black", not "black-translucent": iOS 27 blurs the top edge of installed web apps whose status bar is
  // translucent. The cost is that env(safe-area-inset-top) is 0 in the installed app. iOS reads this once,
  // at install, so a change only takes effect after the Home Screen icon is deleted and re-added.
  appleWebApp: { capable: true, title: "ValoTracker", statusBarStyle: "black", startupImage: STARTUP_IMAGES },
  icons: {
    // Declaring icons here replaces Next's file-convention links, so list every one.
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/32", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
    other: [{ rel: "mask-icon", url: "/mask-icon.svg", color: "#ff4655" }],
  },
  other: {
    // Next writes only the standard mobile-web-app-capable; iOS uses the startup images above only with the
    // Apple name (OutlierTracker has it, and its dark launch frame shows; ours stayed black, then white).
    "apple-mobile-web-app-capable": "yes",
    "msapplication-TileColor": "#0f1923",
    "msapplication-TileImage": "/icons/270",
  },
};

export const viewport: Viewport = {
  themeColor: "#0f1923",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The colours inline, in the page's first bytes: iOS starts showing an installed app on the page's first
    // frame, which comes before the stylesheet applies. Without them that frame is white, a grey flash as
    // the launch fades it in (phone recordings, 2026-10-01/02). OutlierTracker's index.html does the same.
    <html lang="en" className={`${body.variable} ${display.variable}`} style={{ backgroundColor: BG, colorScheme: "dark" }}>
      <head>
        <meta name="color-scheme" content="dark" />
        {/* Nearly every image comes from here; open the connection before the first one is asked for. */}
        <link rel="preconnect" href="https://media.valorant-api.com" crossOrigin="anonymous" />
        <PrebootHead />
      </head>
      <body>
        <PrebootSplash />
        {children}
      </body>
    </html>
  );
}
