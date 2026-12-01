import type { Metadata } from "next";
import localFont from "next/font/local";
import { cache } from "react";
import { DemoProvider } from "@/lib/store";
import { ToastViewport } from "@/components/toast-viewport";
import { SubtleMotion } from "@/components/subtle-motion";
import { AskPaydan } from "@/components/assistant/ask-paydan";
import { JsonLd } from "@/components/seo/json-ld";
import "./globals.css";
import { publicCatalogSnapshot } from "@/server/public-catalog";
import { absoluteSiteUrl, siteUrl } from "@/lib/site-url";

const manrope = localFont({
  src: "./fonts/manrope-latin.woff2",
  weight: "200 800",
  variable: "--font-manrope",
  display: "swap",
  adjustFontFallback: "Arial",
});

const newsreader = localFont({
  src: "./fonts/newsreader-latin.woff2",
  weight: "400 600",
  variable: "--font-newsreader",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

export const revalidate = 300;

const loadPublicCatalog = cache(publicCatalogSnapshot);

const indexingEnabled = process.env.SITE_INDEXING_ENABLED === "true";

export async function generateMetadata(): Promise<Metadata> {
  const state = await loadPublicCatalog();
  const storeName = state.settings.storeName || "Paydan";
  return {
    metadataBase: new URL(siteUrl()),
    title: {
      default: `${storeName} — one storefront, a whole network behind it`,
      template: `%s · ${storeName}`,
    },
    description: `${storeName} lists products from many Nigerian suppliers under one trusted storefront, then coordinates the sourcing and delivery of every order itself.`,
    applicationName: storeName,
    icons: { icon: "/favicon.svg" },
    openGraph: {
      type: "website",
      locale: "en_NG",
      siteName: storeName,
      title: `${storeName} — one storefront, a whole network behind it`,
      description: `${storeName} lists products from many Nigerian suppliers under one trusted storefront, then coordinates the sourcing and delivery of every order itself.`,
      url: siteUrl(),
      images: [
        {
          url: "/paydan-logo-transparent.png",
          alt: `${storeName} logo`,
        },
      ],
    },
    twitter: {
      card: "summary",
      title: `${storeName} — one storefront, a whole network behind it`,
      description: `${storeName} lists products from many Nigerian suppliers under one trusted storefront.`,
      images: ["/paydan-logo-transparent.png"],
    },
    robots: { index: indexingEnabled, follow: indexingEnabled },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const initialState = await loadPublicCatalog();
  return (
    <html lang="en-NG" className={`${manrope.variable} ${newsreader.variable}`}>
      <body>
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "Organization",
                "@id": `${siteUrl()}/#organization`,
                name: initialState.settings.storeName || "PAYDAN",
                url: siteUrl(),
                logo: absoluteSiteUrl("/paydan-logo-transparent.png"),
                email: initialState.settings.supportEmail,
              },
              {
                "@type": "WebSite",
                "@id": `${siteUrl()}/#website`,
                name: initialState.settings.storeName || "PAYDAN",
                url: siteUrl(),
                publisher: { "@id": `${siteUrl()}/#organization` },
              },
            ],
          }}
        />
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <DemoProvider initialState={initialState}>
          {children}
          <ToastViewport />
          <AskPaydan />
          <SubtleMotion />
        </DemoProvider>
      </body>
    </html>
  );
}
