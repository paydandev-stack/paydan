import type { Metadata } from "next";
import { siteUrl } from "@/lib/site-url";
import { HomePageClient } from "./home-client";

export const metadata: Metadata = {
  alternates: { canonical: siteUrl() },
  openGraph: { url: siteUrl() },
};

export default function HomePage() {
  return <HomePageClient />;
}
