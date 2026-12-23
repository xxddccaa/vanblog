import type { Metadata } from "next";
import type { PublicMetaProp } from "../api/getAllData";
import type { Article } from "../types/article";
import { getStyleThemeDigest } from "./shareTheme";
import { getArticlePath } from "./getArticlePath";
import { stripFencedCodeBlocks } from "./htmlPreviewMeta";

export interface SeoMetadataOverrides {
  title?: string;
  description?: string;
  pathname?: string;
  type?: "website" | "article";
  image?: string;
  noIndex?: boolean;
  publishedTime?: string;
  modifiedTime?: string;
  authors?: string[];
  tags?: string[];
}

export const resolveSiteOrigin = (baseUrl?: string): string | undefined => {
  const trimmed = String(baseUrl || "").trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return parsed.origin.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
};

export const resolveAbsoluteUrl = (
  pathOrUrl?: string,
  origin?: string,
): string | undefined => {
  const trimmed = String(pathOrUrl || "").trim();
  if (!trimmed) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    try {
      return new URL(trimmed).toString();
    } catch {
      return undefined;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    return undefined;
  }
  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (origin) {
    try {
      return new URL(normalizedPath, `${origin}/`).toString();
    } catch {
      return normalizedPath;
    }
  }
  return normalizedPath;
};

export const stripMarkdownToPlainText = (
  markdown: string,
  maxLength = 160,
): string => {
  const raw = String(markdown || "");
  if (!raw.trim()) {
    return "";
  }
  const source = stripFencedCodeBlocks(raw);
  if (!source.trim()) {
    return "";
  }

  let text = source
    // Remove HTML comments after CommonMark AST fenced-block removal.
    .replace(/<!--[\s\S]*?-->/g, " ")
    // Strip markdown images completely and unwrap markdown links to their readable text.
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Strip HTML tags and directive fences.
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*:::.*$/gm, " ")
    // Remove leading ATX headings, blockquotes, and list markers.
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}(?:>\s*)+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    // Unwrap inline code and emphasis markers.
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (maxLength > 0 && text.length > maxLength) {
    const sliceLimit = Math.max(1, maxLength - 1);
    text = `${text.slice(0, sliceLimit).trimEnd()}…`;
  }
  return text;
};

const isSafePublicImageUrl = (candidate?: string): string | undefined => {
  const trimmed = String(candidate || "")
    .trim()
    .replace(/^<|>$/g, "");
  if (!trimmed) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    return trimmed;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return undefined;
};

export const sanitizeExplicitCoverImageUrl = (rawUrl: unknown): string | undefined => {
  if (typeof rawUrl !== "string") {
    return undefined;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return undefined;
  }
  if (trimmed.startsWith("/static/")) {
    if (trimmed.startsWith("//") || trimmed.includes("\\")) {
      return undefined;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return trimmed;
  } catch {
    return undefined;
  }
};

export const buildOgVersionQuery = (seed: string): string => {
  // Deterministic 32-bit FNV-1a hex suffix to bust cached OG images after content updates.
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

const resolveDiscoverablePostSeo = (
  article: Article,
  fallbackDesc: string,
  styleDigest: string,
): { excerpt: string; coverImage: string } => {
  const isHtmlArticle = article.contentFormat === "html";
  const explicitSummary =
    typeof article.summary === "string"
      ? article.summary.trim().replace(/\s+/g, " ").slice(0, 160)
      : "";
  const htmlExcerpt = article.title
    ? `${article.title} - 单页交互 HTML 作品`
    : fallbackDesc;
  const excerpt =
    explicitSummary ||
    (isHtmlArticle
      ? htmlExcerpt
      : stripMarkdownToPlainText(article.content || "", 160) || fallbackDesc);
  const explicitCover = sanitizeExplicitCoverImageUrl(article.coverImage);
  const ogVersion = buildOgVersionQuery(
    [
      article.id,
      article.updatedAt || article.createdAt || "",
      article.title || "",
      explicitSummary,
      article.contentFormat || "markdown",
      Array.isArray(article.tags) ? article.tags.join(",") : "",
      styleDigest,
    ].join("|"),
  );
  const dynamicOgImage = `/og/post/${encodeURIComponent(getArticlePath(article))}?v=${ogVersion}`;
  const coverImage =
    explicitCover ||
    (isHtmlArticle ? undefined : extractFirstPublicImage(article.content || "")) ||
    dynamicOgImage;
  return { excerpt, coverImage };
};

export const extractFirstPublicImage = (markdown: string): string | undefined => {
  const raw = String(markdown || "");
  if (!raw) {
    return undefined;
  }
  const source = stripFencedCodeBlocks(raw, { keepPreviewTitle: false });
  if (!source.trim()) {
    return undefined;
  }

  const candidates: Array<{ index: number; url: string }> = [];
  const collectMatches = (regex: RegExp) => {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(source)) !== null) {
      const safeUrl = isSafePublicImageUrl(match[1]);
      if (safeUrl && typeof match.index === "number") {
        candidates.push({ index: match.index, url: safeUrl });
      }
    }
  };
  collectMatches(/!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g);
  collectMatches(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi);

  candidates.sort((a, b) => a.index - b.index);
  return candidates[0]?.url;
};

export const resolvePublicFavicon = (siteInfo?: {
  favicon?: string;
  authorLogo?: string;
  siteLogo?: string;
}): string => {
  const candidates = [siteInfo?.favicon, siteInfo?.authorLogo, siteInfo?.siteLogo];
  for (const candidate of candidates) {
    const trimmed = String(candidate || "").trim();
    if (
      trimmed &&
      trimmed !== "/favicon.ico" &&
      trimmed !== "/static/img/favicon.ico"
    ) {
      return trimmed;
    }
  }
  return "/logo.svg";
};

export const buildSiteMetadata = (
  publicMeta: PublicMetaProp,
  overrides: SeoMetadataOverrides = {},
): Metadata => {
  const siteInfo = publicMeta?.meta?.siteInfo;
  const siteName = String(siteInfo?.siteName || "VanBlog").trim() || "VanBlog";
  const origin = resolveSiteOrigin(siteInfo?.baseUrl);
  const title = String(overrides.title || siteName).trim() || siteName;
  const description =
    String(overrides.description ?? siteInfo?.siteDesc ?? siteName).trim() ||
    siteName;
  const faviconHref = resolvePublicFavicon(siteInfo);
  const defaultLogo =
    String(siteInfo?.siteLogo || siteInfo?.authorLogo || "").trim() ||
    "/logo.svg";
  const rawImage = overrides.image !== undefined ? overrides.image : defaultLogo;
  const resolvedImage =
    resolveAbsoluteUrl(rawImage, origin) || (rawImage ? rawImage : undefined);
  const canonical = overrides.pathname
    ? resolveAbsoluteUrl(overrides.pathname, origin) || overrides.pathname
    : undefined;
  const noIndex =
    siteInfo?.privateSite === "true" || Boolean(overrides.noIndex);
  const type = overrides.type || "website";
  const openGraphUrl = canonical || origin;

  return {
    metadataBase: origin ? new URL(origin) : undefined,
    title,
    description,
    icons: {
      icon: faviconHref,
      shortcut: faviconHref,
    },
    alternates: canonical ? { canonical } : undefined,
    robots: noIndex
      ? { index: false, follow: false }
      : { index: true, follow: true },
    openGraph: {
      type,
      siteName,
      title,
      description,
      url: openGraphUrl,
      images: resolvedImage ? [{ url: resolvedImage }] : undefined,
      ...(type === "article"
        ? {
            publishedTime: overrides.publishedTime || undefined,
            modifiedTime: overrides.modifiedTime || undefined,
            authors:
              overrides.authors && overrides.authors.length
                ? overrides.authors
                : undefined,
            tags:
              overrides.tags && overrides.tags.length
                ? overrides.tags
                : undefined,
          }
        : {}),
    },
    twitter: {
      card: resolvedImage ? "summary_large_image" : "summary",
      title,
      description,
      images: resolvedImage ? [resolvedImage] : undefined,
    },
  };
};

export const safeDecodeRouteParam = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const buildNamedPageMetadata = (
  publicMeta: PublicMetaProp,
  pageTitle: string,
  pathname: string,
  extra: Pick<SeoMetadataOverrides, "description" | "image"> = {},
): Metadata => {
  const siteName =
    String(publicMeta?.meta?.siteInfo?.siteName || "VanBlog").trim() ||
    "VanBlog";
  const normalizedTitle = String(pageTitle || "").trim();
  return buildSiteMetadata(publicMeta, {
    title: normalizedTitle ? `${normalizedTitle} - ${siteName}` : siteName,
    pathname,
    description: extra.description,
    image: extra.image,
  });
};

export const buildPostMetadata = (
  publicMeta: PublicMetaProp,
  article: Article | null | undefined,
): Metadata => {
  if (!article) {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }

  const siteInfo = publicMeta?.meta?.siteInfo;
  const siteName = String(siteInfo?.siteName || "VanBlog").trim() || "VanBlog";
  const isPrivateSite = siteInfo?.privateSite === "true";
  const isProtected =
    Boolean(article.private) ||
    Boolean(article.hidden) ||
    article.publicDiscoverable === false ||
    isPrivateSite;
  const pathname = `/post/${getArticlePath(article)}`;
  const title = article.title ? `${article.title} - ${siteName}` : siteName;
  const fallbackDesc =
    String(siteInfo?.siteDesc || siteName).trim() || siteName;
  const fallbackLogo =
    String(siteInfo?.siteLogo || siteInfo?.authorLogo || "").trim() ||
    "/logo.svg";

  if (isProtected) {
    // Never extract excerpts, inline images, or structured article details from protected content.
    return buildSiteMetadata(publicMeta, {
      title,
      description: fallbackDesc,
      pathname,
      type: "article",
      image: fallbackLogo,
      noIndex:
        isPrivateSite ||
        Boolean(article.hidden) ||
        article.publicDiscoverable === false,
    });
  }

  const styleDigest = getStyleThemeDigest(siteInfo?.styleConfig, siteInfo?.defaultTheme);
  const { excerpt, coverImage } = resolveDiscoverablePostSeo(article, fallbackDesc, styleDigest);
  const authorName = String(article.author || siteInfo?.author || "").trim();

  return buildSiteMetadata(publicMeta, {
    title,
    description: excerpt,
    pathname,
    type: "article",
    image: coverImage,
    publishedTime: article.createdAt,
    modifiedTime: article.updatedAt,
    authors: authorName ? [authorName] : undefined,
    tags:
      Array.isArray(article.tags) && article.tags.length
        ? article.tags
        : undefined,
  });
};

export const buildWebsiteJsonLd = (
  publicMeta: PublicMetaProp,
): Record<string, unknown> | null => {
  const siteInfo = publicMeta?.meta?.siteInfo;
  if (siteInfo?.privateSite === "true") {
    return null;
  }
  const siteName = String(siteInfo?.siteName || "VanBlog").trim() || "VanBlog";
  const description =
    String(siteInfo?.siteDesc || siteName).trim() || siteName;
  const origin = resolveSiteOrigin(siteInfo?.baseUrl);
  const authorName = String(siteInfo?.author || "").trim();
  const payload: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteName,
    description,
    url: origin || "/",
  };
  if (authorName) {
    payload.author = {
      "@type": "Person",
      name: authorName,
    };
  }
  return payload;
};

export const buildArticleJsonLd = (
  publicMeta: PublicMetaProp,
  article: Article | null | undefined,
): Record<string, unknown> | null => {
  const siteInfo = publicMeta?.meta?.siteInfo;
  if (
    !article ||
    article.private ||
    article.hidden ||
    article.publicDiscoverable === false ||
    siteInfo?.privateSite === "true"
  ) {
    return null;
  }
  const siteName = String(siteInfo?.siteName || "VanBlog").trim() || "VanBlog";
  const origin = resolveSiteOrigin(siteInfo?.baseUrl);
  const pathname = `/post/${getArticlePath(article)}`;
  const url = resolveAbsoluteUrl(pathname, origin) || pathname;
  const fallbackDesc =
    String(siteInfo?.siteDesc || siteName).trim() || siteName;
  const styleDigest = getStyleThemeDigest(siteInfo?.styleConfig, siteInfo?.defaultTheme);
  const { excerpt, coverImage } = resolveDiscoverablePostSeo(article, fallbackDesc, styleDigest);
  const resolvedImage = resolveAbsoluteUrl(coverImage, origin) || coverImage;
  const authorName = String(article.author || siteInfo?.author || "").trim();

  const payload: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: article.title,
    description: excerpt,
    url,
    datePublished: article.createdAt || undefined,
    dateModified: article.updatedAt || article.createdAt || undefined,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": url,
    },
  };
  if (authorName) {
    payload.author = {
      "@type": "Person",
      name: authorName,
    };
  }
  if (Array.isArray(article.tags) && article.tags.length > 0) {
    payload.keywords = article.tags.join(", ");
  }
  if (resolvedImage) {
    payload.image = [resolvedImage];
  }
  return payload;
};

export const serializeJsonLd = (payload: Record<string, unknown>): string =>
  JSON.stringify(payload).replace(/</g, "\\u003c");
