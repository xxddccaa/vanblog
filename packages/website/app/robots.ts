import type { MetadataRoute } from "next";
import { getPublicMeta } from "../api/getAllData";

export const dynamic = "force-dynamic";

const resolveSitemapUrl = (baseUrl?: string): string => {
  const normalized = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(normalized)) {
    return `${normalized}/sitemap.xml`;
  }
  return "/sitemap.xml";
};

export default async function robots(): Promise<MetadataRoute.Robots> {
  try {
    const publicMeta = await getPublicMeta();
    const siteInfo = publicMeta?.meta?.siteInfo;
    if (siteInfo?.privateSite === "true") {
      return {
        rules: [
          {
            userAgent: "*",
            disallow: "/",
          },
        ],
      };
    }

    return {
      rules: [
        {
          userAgent: "*",
          allow: "/",
          disallow: ["/api/", "/admin/", "/preview/", "/sandbox/"],
        },
      ],
      sitemap: resolveSitemapUrl(siteInfo?.baseUrl),
    };
  } catch {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: ["/api/", "/admin/", "/preview/", "/sandbox/"],
        },
      ],
      sitemap: "/sitemap.xml",
    };
  }
}
