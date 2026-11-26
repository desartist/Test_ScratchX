import React from "react";
import "./globals.css";
import styles from "./layout.module.css";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { SubscriptionProvider } from "@/components/subscription/SubscriptionContext";
import QueryProvider from "@/components/providers/QueryProvider";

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
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning style={{ colorScheme: 'light' }}>
      <head>
        {/* The app fonts (Afacad, Afacad Flux). Loaded with a <link>: a remote @import in globals.css is
            dropped by the build, which left every page on the fallback font. The family names stay
            'Afacad' / 'Afacad Flux', so var(--font-afacad) and the CSS that names them directly both work. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* This is the App Router root layout, so the link loads on every page (the rule is for pages/_document). */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Afacad:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Afacad+Flux:wght@100..1000&display=swap"
        />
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
