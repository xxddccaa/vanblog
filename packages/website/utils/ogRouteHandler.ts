import type { StyleConfigV1 } from "@vanblog/style-engine";
import { NextRequest, NextResponse } from "next/server";
import { getServerBaseUrl } from "./loadConfig";
import { renderFallbackOgPng, renderOgPng, type OgTemplateInput } from "./ogImage";

const FETCH_TIMEOUT_MS = 3000;

interface ServerOgFallback {
  discoverable: false;
  kind: "fallback";
  siteName?: string;
  siteDesc?: string;
  styleConfig?: StyleConfigV1;
}

interface ServerOgPost {
  discoverable: true;
  kind: "post" | "work";
  id: number;
  pathname: string;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  author: string;
  updatedAt: string;
  siteName: string;
  siteDesc: string;
  styleConfig?: StyleConfigV1;
  versionTag: string;
}

interface ServerOgSeries {
  discoverable: true;
  kind: "series";
  slug: string;
  title: string;
  summary: string;
  publishedCount: number;
  updatedAt: string;
  siteName: string;
  siteDesc: string;
  styleConfig?: StyleConfigV1;
  versionTag: string;
}

type ServerOgData = ServerOgFallback | ServerOgPost | ServerOgSeries;

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function sanitizeCacheTagSegment(value: string | number | undefined | null): string {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "unknown";
}

function buildFallbackHeaders(): Record<string, string> {
  return {
    "Content-Type": "image/png",
    "Cache-Control": "private, no-store",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
  };
}

function buildPublicHeaders(etag: string, cacheTags: string[]): Record<string, string> {
  return {
    "Content-Type": "image/png",
    "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
    "Cache-Tag": cacheTags.join(","),
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  };
}

function matchesIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (!headerValue) {
    return false;
  }
  return headerValue
    .split(",")
    .map((part) => part.trim())
    .some((candidate) => candidate === etag || candidate === `W/${etag}` || candidate === "*");
}

/**
 * Generates an offline 1200x630 PNG OG image for public posts, HTML works, or series.
 * Always calls the backend anonymously without internal bypass headers so hidden,
 * password-protected, private-category, and private-site content falls back safely.
 */
export async function handleOgImageRoute(
  request: NextRequest,
  options: {
    kind: "post" | "series";
    rawParam: string;
  },
): Promise<NextResponse> {
  const decodedParam = safeDecodeParam(options.rawParam || "").trim();
  let serverPayload: ServerOgData | null = null;

  if (decodedParam) {
    try {
      const endpoint = `${getServerBaseUrl()}api/public/og/${options.kind}/${encodeURIComponent(
        decodedParam,
      )}`;
      const upstream = await fetch(endpoint, {
        method: "GET",
        cache: "no-store",
        headers: {
          accept: "application/json",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (upstream.ok) {
        const json = await upstream.json();
        if (json?.statusCode === 200 && json?.data && typeof json.data === "object") {
          serverPayload = json.data as ServerOgData;
        }
      }
    } catch {
      serverPayload = null;
    }
  }

  if (!serverPayload || serverPayload.discoverable !== true) {
    const fallbackBuf = await renderFallbackOgPng(
      serverPayload?.siteName || "VanBlog",
      serverPayload?.siteDesc || "",
      serverPayload?.styleConfig,
    );
    return new NextResponse(new Uint8Array(fallbackBuf), {
      status: 200,
      headers: buildFallbackHeaders(),
    });
  }

  const versionTag = String(serverPayload.versionTag || "v1");
  const etag = `"og-${versionTag}"`;

  const cacheTags =
    serverPayload.kind === "series"
      ? ["og-public", `og-series:${sanitizeCacheTagSegment(serverPayload.slug)}`]
      : [
          "og-public",
          `og-post:${sanitizeCacheTagSegment(serverPayload.id)}`,
          ...(serverPayload.pathname
            ? [`og-post:${sanitizeCacheTagSegment(serverPayload.pathname)}`]
            : []),
        ];

  const publicHeaders = buildPublicHeaders(etag, Array.from(new Set(cacheTags)));
  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: publicHeaders,
    });
  }

  try {
    const pngBuffer = await renderOgPng(serverPayload as OgTemplateInput);
    return new NextResponse(new Uint8Array(pngBuffer), {
      status: 200,
      headers: publicHeaders,
    });
  } catch {
    const fallbackBuf = await renderFallbackOgPng(
      serverPayload.siteName || "VanBlog",
      serverPayload.siteDesc || "",
      serverPayload.styleConfig,
    );
    return new NextResponse(new Uint8Array(fallbackBuf), {
      status: 200,
      headers: buildFallbackHeaders(),
    });
  }
}
