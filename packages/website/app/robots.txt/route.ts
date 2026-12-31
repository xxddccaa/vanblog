import { NextResponse } from "next/server";
import { getPublicMeta } from "../../api/getAllData";

export const dynamic = "force-dynamic";

const PRIVATE_NO_STORE_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

const PUBLIC_ROBOTS_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=0, must-revalidate",
  "CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  "Cloudflare-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  "X-Content-Type-Options": "nosniff",
};

const DISALLOW_ALL_BODY = "User-agent: *\nDisallow: /\n";

const resolveSitemapUrl = (baseUrl?: string): string => {
  const normalized = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(normalized)) {
    return `${normalized}/sitemap.xml`;
  }
  return "/sitemap.xml";
};

export async function GET() {
  let publicMeta;
  try {
    publicMeta = await getPublicMeta();
  } catch {
    return new NextResponse(DISALLOW_ALL_BODY, {
      status: 200,
      headers: PRIVATE_NO_STORE_HEADERS,
    });
  }

  const siteInfo = publicMeta?.meta?.siteInfo;
  // Fail closed when upstream metadata is missing or private-site mode is enabled.
  if (!siteInfo || siteInfo.privateSite === "true") {
    return new NextResponse(DISALLOW_ALL_BODY, {
      status: 200,
      headers: PRIVATE_NO_STORE_HEADERS,
    });
  }

  const sitemapUrl = resolveSitemapUrl(siteInfo.baseUrl);
  const body = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /admin/",
    "Disallow: /preview/",
    "Disallow: /sandbox/",
    "",
    `Sitemap: ${sitemapUrl}`,
    "",
  ].join("\n");

  return new NextResponse(body, {
    status: 200,
    headers: PUBLIC_ROBOTS_HEADERS,
  });
}
