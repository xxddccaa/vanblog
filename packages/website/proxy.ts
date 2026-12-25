import { NextRequest, NextResponse } from "next/server";
import {
  getThemeVariantForPublicHtml,
  hasAuthenticatedCookie,
  hasAuthLikeHeader,
  shouldNormalizePublicHtmlPath,
  stripTrackingSearchParams,
} from "./utils/cacheKeyNormalization";
import {
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxHostContentSecurityPolicy,
  HTML_SANDBOX_HOST_PATH,
  HTML_SANDBOX_RUNNER_PATH,
} from "./utils/htmlSandbox";
import {
  buildPrivateSiteLoginPath,
  checkPrivateSiteAccess,
  isPrivateSitePagePath,
  PRIVATE_SITE_ACCESS_COOKIE,
  readAccessCookie,
} from "./utils/privateSiteGate";

const STYLE_PREVIEW_PATH = "/preview/theme";

export const buildContentSecurityPolicy = (
  nonce: string,
  isDev = process.env.NODE_ENV === "development",
) => {
  // React/Turbopack dev mode calls eval() to reconstruct callstacks in the browser.
  const scriptSrc = isDev
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`
    : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`;
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https:",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https:",
    "connect-src 'self' https: wss:",
    "media-src 'self' blob: https:",
    "worker-src 'self' blob:",
    "frame-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'",
  ].join("; ");
};

const applyContentSecurityPolicy = (
  response: NextResponse,
  contentSecurityPolicy: string,
) => {
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  return response;
};

const appendThemeVaryHeader = (response: NextResponse) => {
  response.headers.append("Vary", "x-vanblog-theme");
  return response;
};

// A private site must never be stored by a shared cache (CDN).
const applyPrivateCacheHeaders = (response: NextResponse) => {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("CDN-Cache-Control", "no-store");
  response.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
  response.headers.delete("Cache-Tag");
  return response;
};

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === HTML_SANDBOX_HOST_PATH) {
    const nonce = btoa(crypto.randomUUID());
    const hostCsp = buildHtmlSandboxHostContentSecurityPolicy(nonce);
    const securedRequestHeaders = new Headers(request.headers);
    securedRequestHeaders.set("x-nonce", nonce);
    const response = NextResponse.next({
      request: {
        headers: securedRequestHeaders,
      },
    });
    response.headers.set("Content-Security-Policy", hostCsp);
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  if (request.nextUrl.pathname === HTML_SANDBOX_RUNNER_PATH) {
    const sandboxCsp = buildHtmlSandboxContentSecurityPolicy();
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy", sandboxCsp);
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  if (
    request.nextUrl.pathname === "/og" ||
    request.nextUrl.pathname.startsWith("/og/")
  ) {
    const response = NextResponse.next();
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  }

  const nonce = btoa(crypto.randomUUID());
  const contentSecurityPolicy = buildContentSecurityPolicy(nonce);
  const securedRequestHeaders = new Headers(request.headers);
  const isPreview = request.nextUrl.pathname === STYLE_PREVIEW_PATH;
  securedRequestHeaders.delete("x-vanblog-preview");
  if (isPreview) {
    securedRequestHeaders.set("x-vanblog-preview", "theme");
  }
  securedRequestHeaders.set("x-nonce", nonce);
  securedRequestHeaders.set("content-security-policy", contentSecurityPolicy);
  const next = (requestHeaders = securedRequestHeaders) =>
    applyContentSecurityPolicy(
      NextResponse.next({
        request: {
          headers: requestHeaders,
        },
      }),
      contentSecurityPolicy,
    );

  const cookieHeader = request.headers?.get?.("cookie");

  if (isPrivateSitePagePath(request.nextUrl.pathname)) {
    const accessToken = readAccessCookie(cookieHeader);
    const access = await checkPrivateSiteAccess(accessToken);
    if (access.unavailable) {
      const unavailableResponse = new NextResponse("Service Unavailable", {
        status: 503,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Retry-After": "5",
        },
      });
      return applyPrivateCacheHeaders(
        applyContentSecurityPolicy(unavailableResponse, contentSecurityPolicy),
      );
    }
    if (access.privateSite) {
      if (!access.allowed) {
        const loginUrl = new URL(
          buildPrivateSiteLoginPath(request.nextUrl.pathname, request.nextUrl.search),
          request.url,
        );
        const redirect = NextResponse.redirect(loginUrl, 307);
        if (accessToken) {
          // The stored session is no longer valid; drop it so the login page starts clean.
          redirect.cookies.set(PRIVATE_SITE_ACCESS_COOKIE, "", { path: "/", maxAge: 0 });
        }
        return applyPrivateCacheHeaders(
          applyContentSecurityPolicy(redirect, contentSecurityPolicy),
        );
      }
      if (!isPreview) {
        return applyPrivateCacheHeaders(next());
      }
    }
  }

  if (isPreview) {
    const previewResponse = applyPrivateCacheHeaders(next());
    previewResponse.headers.set("X-Robots-Tag", "noindex, nofollow");
    return previewResponse;
  }

  if (!["GET", "HEAD"].includes(request.method)) {
    return next();
  }

  if (
    hasAuthLikeHeader(request.headers) ||
    hasAuthenticatedCookie(cookieHeader)
  ) {
    return next();
  }

  if (!shouldNormalizePublicHtmlPath(request.nextUrl.pathname)) {
    return next();
  }

  const requestHeaders = new Headers(securedRequestHeaders);
  const themeVariant = getThemeVariantForPublicHtml(cookieHeader);
  if (themeVariant) {
    requestHeaders.set("x-vanblog-theme", themeVariant);
  } else {
    requestHeaders.delete("x-vanblog-theme");
  }

  const normalized = stripTrackingSearchParams(request.nextUrl);
  if (!normalized.changed) {
    return appendThemeVaryHeader(
      next(requestHeaders),
    );
  }

  return applyContentSecurityPolicy(
    appendThemeVaryHeader(NextResponse.redirect(normalized.url, 308)),
    contentSecurityPolicy,
  );
}

export const config = {
  matcher: ["/:path*"],
};
