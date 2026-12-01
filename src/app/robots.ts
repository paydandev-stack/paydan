import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  const enabled = process.env.SITE_INDEXING_ENABLED === "true";
  return {
    rules: enabled
      ? {
          userAgent: "*",
          allow: "/",
          disallow: [
            "/admin/",
            "/account/",
            "/dashboard",
            "/api/",
            "/checkout/",
          ],
        }
      : { userAgent: "*", disallow: "/" },
    sitemap: `${site}/sitemap.xml`,
    host: site,
  };
}
