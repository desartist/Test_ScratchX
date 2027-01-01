import React from "react";
import "./globals.css";
import "./fontNumbers.css";
import { TYPEKIT_KIT_URL } from "@/lib/fonts/fontNumbers";
import styles from "./layout.module.css";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { SubscriptionProvider } from "@/components/subscription/SubscriptionContext";
import QueryProvider from "@/components/providers/QueryProvider";
import { IS_DEMO, DEMO_FLAG_GLOBAL } from "@/lib/demoMode";
import { ADDON_FLAG_GLOBAL, LUCKY_DRAW_ADDON_ENABLED } from "@/lib/featureFlags";

// Browser bar / installed-app title bar colour (matches app/manifest.js).
export const viewport = {
  themeColor: "#010f44",
};

export const metadata = {
  title: "ScratchX | Premium Digital Rewards & Customer Engagement Platform",
  description:
    "ScratchX helps retailers create digital scratch card campaigns, rewards, cashback offers, and loyalty experiences that increase customer engagement, retention, and repeat purchases.",
  metadataBase: new URL("https://test.thescratchx.com"),
  openGraph: {
    title: "ScratchX | Reward Customers. Bring Them Back.",
    description:
      "Create digital scratch-card campaigns, rewards, cashback offers, and customer engagement experiences that drive loyalty, retention, and repeat customers.",
    url: "https://test.thescratchx.com",
    siteName: "ScratchX",
    images: [
      {
        url: "/ScratchX.webp",
        width: 1200,
        height: 630,
        alt: "ScratchX – Digital Scratch Card Campaigns",
      },
    ],
    type: "website",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: "ScratchX | Reward Customers. Bring Them Back.",
    description:
      "Create digital scratch-card campaigns, rewards, cashback offers, and customer engagement experiences that drive loyalty, retention, and repeat customers.",
    images: ["/ScratchX.webp"],
  },
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/icons/apple-touch-icon.png",
  },
  // Home-screen install (manifest: app/manifest.js).
  appleWebApp: {
    capable: true,
    title: "ScratchX",
    statusBarStyle: "default",
  },
  keywords: [
    "scratch card campaigns",
    "digital rewards",
    "customer loyalty",
    "cashback offers",
    "retail engagement",
    "loyalty platform",
    "customer retention",
    "digital rewards platform",
    "customer engagement platform",
    "customer loyalty platform",
    "customer retention platform",
    "retail loyalty platform",
    "digital scratch card platform",
    "scratch card campaigns",
    "customer rewards platform",
    "cashback offers",
    "retail engagement",
    "customer retention software",
    "customer loyalty software",
    "repeat customer platform",
    "customer engagement campaigns",
    "interactive reward experiences",
    "drive repeat purchases",
    "turn purchases into repeat customers",
    "ScratchX"
  ],
  authors: [{ name: "ScratchX" }],
  creator: "ScratchX",
  publisher: "ScratchX",
  // demo.thescratchx.com is never indexed (see lib/demoMode.js); everywhere else, unchanged.
  robots: IS_DEMO
    ? { index: false, follow: false, googleBot: { index: false, follow: false } }
    : {
        index: true,
        follow: true,
        googleBot: { index: true, follow: true },
      },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning style={{ colorScheme: 'light' }}>
      <head>
        {/* The app fonts: the Adobe Fonts kit (Poppins for text, Avenir for numbers; see app/globals.css
            and app/fontNumbers.css). */}
        <link rel="preconnect" href="https://use.typekit.net" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://p.typekit.net" crossOrigin="anonymous" />
        <link rel="stylesheet" href={TYPEKIT_KIT_URL} />
        {/* Demo Mode: DEMO_MODE is a server variable, so tell the browser before any app code runs
            (lib/demoMode.js reads this in client components). Only on the demo deployment. */}
        {IS_DEMO && <script dangerouslySetInnerHTML={{ __html: `window.${DEMO_FLAG_GLOBAL}=true;` }} />}
        {/* The same for the Lucky Draw add-on, where it is switched on (lib/featureFlags.js). */}
        {LUCKY_DRAW_ADDON_ENABLED && <script dangerouslySetInnerHTML={{ __html: `window.${ADDON_FLAG_GLOBAL}=true;` }} />}
      </head>
      <body suppressHydrationWarning>
        <QueryProvider>
          <AuthProvider>
            <SubscriptionProvider>
              <main className={styles.mainContent}>{children}</main>
            </SubscriptionProvider>
          </AuthProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
