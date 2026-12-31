import { NextRequest, NextResponse } from "next/server";
import { getServerBaseUrl } from "../../../../../utils/loadConfig";
import { readAccessCookie } from "../../../../../utils/privateSiteGate";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const rawId = String(id || "").trim();
  if (!rawId) {
    return new NextResponse("Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  }

  // Forward only the caller's session cookie (never the internal bypass token) so
  // private-site authorization stays enforced end-to-end by the API server.
  const accessToken = readAccessCookie(request.headers.get("cookie"));
  const upstreamHeaders: Record<string, string> = {};
  if (accessToken) {
    upstreamHeaders.token = accessToken;
  }

  try {
    const upstreamUrl = `${getServerBaseUrl()}api/public/article/${encodeURIComponent(rawId)}/markdown`;
    const upstreamRes = await fetch(upstreamUrl, {
      cache: "no-store",
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(8_000),
    });

    if (!upstreamRes.ok) {
      return new NextResponse(upstreamRes.status === 401 ? "Unauthorized" : "Not Found", {
        status: upstreamRes.status === 401 ? 401 : 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "private, no-store, max-age=0",
          "CDN-Cache-Control": "no-store",
          "Cloudflare-CDN-Cache-Control": "no-store",
        },
      });
    }

    const body = await upstreamRes.text();
    const upstreamCacheControl = upstreamRes.headers.get("cache-control") || "";
    const isPrivateResponse = upstreamCacheControl.includes("private") || Boolean(accessToken);

    const headers = new Headers({
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    });

    if (isPrivateResponse) {
      headers.set("Cache-Control", "private, no-store, max-age=0");
      headers.set("CDN-Cache-Control", "no-store");
      headers.set("Cloudflare-CDN-Cache-Control", "no-store");
    } else {
      headers.set("Cache-Control", "public, max-age=0, must-revalidate");
      headers.set("CDN-Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
      headers.set(
        "Cloudflare-CDN-Cache-Control",
        "public, s-maxage=3600, stale-while-revalidate=86400",
      );
    }

    const lastModified = upstreamRes.headers.get("last-modified");
    if (lastModified) {
      headers.set("Last-Modified", lastModified);
    }

    return new NextResponse(body, { status: 200, headers });
  } catch {
    return new NextResponse("Service Unavailable", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  }
}
