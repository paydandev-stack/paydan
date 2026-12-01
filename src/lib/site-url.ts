const fallbackSiteUrl = "https://www.paydan.store";

/** Canonical public origin. Authentication origins are only a local fallback. */
export function siteUrl() {
  const configured =
    process.env.SITE_URL || process.env.BETTER_AUTH_URL || fallbackSiteUrl;
  try {
    const url = new URL(configured);
    return `${url.protocol}//${url.host}`;
  } catch {
    return fallbackSiteUrl;
  }
}

export function absoluteSiteUrl(path = "/") {
  return new URL(path, `${siteUrl()}/`).toString();
}
