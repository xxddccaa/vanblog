import { NextResponse } from "next/server";
import { getPublicMeta } from "../../api/getAllData";
import { getArticlesByOption } from "../../api/getArticles";
import { getArticlePath } from "../../utils/getArticlePath";

export const dynamic = "force-dynamic";

const normalizeBaseUrl = (baseUrl?: string): string => {
  const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
};

const toAbsoluteOrRelative = (origin: string, path: string): string =>
  origin ? `${origin}${path}` : path;

const cleanInline = (value?: string | null): string =>
  String(value || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const NO_STORE_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
};

export async function GET() {
  let publicMeta;
  try {
    publicMeta = await getPublicMeta();
  } catch {
    return new NextResponse("Service Unavailable", {
      status: 503,
      headers: NO_STORE_HEADERS,
    });
  }

  const siteInfo = publicMeta?.meta?.siteInfo;
  if (!siteInfo) {
    return new NextResponse("Service Unavailable", {
      status: 503,
      headers: NO_STORE_HEADERS,
    });
  }
  if (siteInfo.privateSite === "true") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: {
        ...NO_STORE_HEADERS,
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  let articles: Awaited<ReturnType<typeof getArticlesByOption>>["articles"] = [];
  try {
    const result = await getArticlesByOption({
      page: 1,
      pageSize: 100,
      toListView: true,
      sortCreatedAt: "desc",
    });
    articles = (result.articles || []).filter(
      (article) =>
        article &&
        !article.private &&
        !article.hidden &&
        article.publicDiscoverable !== false,
    );
  } catch {
    return new NextResponse("Service Unavailable", {
      status: 503,
      headers: NO_STORE_HEADERS,
    });
  }

  const origin = normalizeBaseUrl(siteInfo?.baseUrl);
  const siteName = cleanInline(siteInfo?.siteName) || "VanBlog";
  const siteDesc = cleanInline(siteInfo?.siteDesc);
  const author = cleanInline(siteInfo?.author);

  const lines: string[] = [`# ${siteName}`];
  if (siteDesc) {
    lines.push("", `> ${siteDesc}`);
  }

  lines.push("", "## Site Overview");
  if (author) {
    lines.push(`- Author: ${author}`);
  }
  if (origin) {
    lines.push(`- Home: ${origin}/`);
  }
  lines.push(`- Sitemap: ${toAbsoluteOrRelative(origin, "/sitemap.xml")}`);
  if (publicMeta?.rssEnabled !== false && siteInfo?.showRSS !== "false") {
    lines.push(`- RSS Feed: ${toAbsoluteOrRelative(origin, "/rss/feed.xml")}`);
  }

  lines.push(
    "",
    "## Key Pages",
    `- [Home](${toAbsoluteOrRelative(origin, "/")})`,
    `- [Archive](${toAbsoluteOrRelative(origin, "/archive")})`,
    `- [Series](${toAbsoluteOrRelative(origin, "/series")})`,
    `- [Categories](${toAbsoluteOrRelative(origin, "/category")})`,
    `- [Tags](${toAbsoluteOrRelative(origin, "/tag")})`,
    `- [About](${toAbsoluteOrRelative(origin, "/about")})`,
  );

  if (articles.length > 0) {
    lines.push("", "## Articles");
    for (const article of articles) {
      const title = cleanInline(article.title) || `Article ${article.id}`;
      const articlePath = encodeURIComponent(String(getArticlePath(article)));
      const htmlUrl = toAbsoluteOrRelative(origin, `/post/${articlePath}`);
      const summary = cleanInline(article.summary);
      if (article.contentFormat === "html") {
        lines.push(`- [${title}](${htmlUrl})${summary ? `: ${summary}` : ""}`);
      } else {
        const mdUrl = toAbsoluteOrRelative(origin, `/post/${articlePath}.md`);
        lines.push(
          `- [${title}](${mdUrl})${summary ? `: ${summary}` : ""} ([HTML](${htmlUrl}))`,
        );
      }
    }
  }

  return new NextResponse(`${lines.join("\n")}\n`, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      "Cloudflare-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
