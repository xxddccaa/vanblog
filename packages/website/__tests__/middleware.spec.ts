import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildContentSecurityPolicy, proxy, config } from "../proxy";
import {
  HTML_SANDBOX_HOST_URL,
  HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
  HTML_SANDBOX_RUNNER_URL,
} from "../utils/htmlSandbox";
import { resetPrivateSiteGateCache } from "../utils/privateSiteGate";

const stubPrivateSiteAccess = (data: { privateSite: boolean; allowed: boolean }) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ statusCode: 200, data }) })),
  );

describe("website proxy cache normalization", () => {
  beforeEach(() => {
    resetPrivateSiteGateCache();
    stubPrivateSiteAccess({ privateSite: false, allowed: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses nonce-based script CSP without unsafe script fallbacks", async () => {
    const policy = buildContentSecurityPolicy("test-nonce");

    expect(policy).toContain("script-src 'self' 'nonce-test-nonce' 'strict-dynamic'");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-eval'/);
  });

  it("allows unsafe-eval in development mode for Next.js dev tooling", () => {
    vi.stubEnv("NODE_ENV", "development");
    try {
      const policy = buildContentSecurityPolicy("test-nonce");
      expect(policy).toContain(
        "script-src 'self' 'nonce-test-nonce' 'strict-dynamic' 'unsafe-eval'",
      );
      expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("redirects public html requests to a tracking-param-free url", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/post/stable-shell?utm_source=x&fbclid=y&page=2"),
    } as any);

    expect(result.status).toBe(308);
    expect(result.headers.get("location")).toBe(
      "https://example.com/post/stable-shell?page=2",
    );
  });

  it("redirects public html requests to a stable query-param order", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/tag/cloudflare?sort=desc&page=2"),
    } as any);

    expect(result.status).toBe(308);
    expect(result.headers.get("location")).toBe(
      "https://example.com/tag/cloudflare?page=2&sort=desc",
    );
  });

  it("redirects stable public shell routes like about, link, and custom pages", async () => {
    const aboutResult = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/about?utm_source=x"),
    } as any);
    const linkResult = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/link?gclid=y"),
    } as any);
    const customPageResult = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/c/cloudflare-cache?fbclid=z"),
    } as any);

    expect(aboutResult.status).toBe(308);
    expect(aboutResult.headers.get("location")).toBe("https://example.com/about");
    expect(linkResult.status).toBe(308);
    expect(linkResult.headers.get("location")).toBe("https://example.com/link");
    expect(customPageResult.status).toBe(308);
    expect(customPageResult.headers.get("location")).toBe(
      "https://example.com/c/cloudflare-cache",
    );
  });

  it("passes through api routes without redirecting", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/api/public/article/1?utm_source=x"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
  });

  it("passes through non-html aliases and static files without redirecting", async () => {
    const feedResult = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/feed.xml?utm_source=x"),
      headers: new Headers(),
    } as any);
    const robotsResult = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/robots.txt?utm_source=x"),
      headers: new Headers(),
    } as any);

    expect(feedResult.status).toBe(200);
    expect(feedResult.headers.get("x-middleware-next")).toBe("1");
    expect(robotsResult.status).toBe(200);
    expect(robotsResult.headers.get("x-middleware-next")).toBe("1");
  });

  it("passes through clean public html urls", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/tag/cloudflare?page=2"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
    expect(result.headers.get("content-security-policy")).toContain("script-src");
    expect(result.headers.get("x-middleware-override-headers")).toContain("x-nonce");
  });

  it("forwards a normalized theme variant header for anonymous public html requests", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/post/stable-shell"),
      headers: new Headers({
        cookie: "theme=auto; locale=zh-CN",
      }),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
    expect(result.headers.get("x-middleware-override-headers")).toContain("x-vanblog-theme");
    expect(result.headers.get("x-middleware-request-x-vanblog-theme")).toBe("dark");
  });

  it("also redirects HEAD requests for cacheable dynamic public html", async () => {
    const result = await proxy({
      method: "HEAD",
      nextUrl: new URL("https://example.com/moment?utm_source=x&gclid=y"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(308);
    expect(result.headers.get("location")).toBe("https://example.com/moment");
  });

  it("skips normalization for non-read requests", async () => {
    const result = await proxy({
      method: "POST",
      nextUrl: new URL("https://example.com/post/stable-shell?utm_source=x"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
  });

  it("registers a catch-all matcher so normalization runs before public page rendering", async () => {
    expect(config).toEqual({
      matcher: ["/:path*"],
    });
  });

  it("bypasses normalization when auth-like headers are present", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/post/stable-shell?utm_source=x"),
      headers: new Headers({
        authorization: "Bearer secret",
      }),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
  });

  it("bypasses normalization when authenticated cookies are present", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/post/stable-shell?utm_source=x"),
      headers: new Headers({
        cookie: "theme=dark; token=secret",
      }),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
  });

  it("also bypasses normalization when sessionid cookies are present", async () => {
    const result = await proxy({
      method: "GET",
      nextUrl: new URL("https://example.com/post/stable-shell?utm_source=x"),
      headers: new Headers({
        cookie: "theme=dark; sessionid=secret",
      }),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("website proxy private site gate", () => {
  beforeEach(() => {
    resetPrivateSiteGateCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([false, true])("isolates the preview on privateSite=%s", async (privateSite) => {
    stubPrivateSiteAccess({ privateSite, allowed: true });
    const nextUrl = new URL("https://example.com/preview/theme?utm_source=workbench");
    const result = await proxy({
      method: "GET", nextUrl, url: nextUrl.href,
      headers: new Headers({ cookie: "vanblog_token=good; theme=dark" }),
    } as any);
    expect(result.status).toBe(200);
    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(result.headers.get("cache-control")).toContain("private, no-store");
    expect(result.headers.get("cdn-cache-control")).toBe("no-store");
    expect(result.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(result.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(result.headers.get("x-middleware-request-x-vanblog-preview")).toBe("theme");
  });

  it("keeps the private site login gate before preview rendering", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: false });
    const nextUrl = new URL("https://example.com/preview/theme");
    const result = await proxy({ method: "GET", nextUrl, url: nextUrl.href, headers: new Headers() } as any);
    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toContain("/admin/user/login?return=%2Fpreview%2Ftheme");
    expect(result.headers.get("cache-control")).toContain("no-store");
  });

  it("does not treat a path prefix or an incoming header as preview mode", async () => {
    stubPrivateSiteAccess({ privateSite: false, allowed: true });
    const nextUrl = new URL("https://example.com/preview/themes");
    const result = await proxy({
      method: "GET", nextUrl, url: nextUrl.href,
      headers: new Headers({ "x-vanblog-preview": "theme" }),
    } as any);
    expect(result.headers.has("x-robots-tag")).toBe(false);
    expect(result.headers.has("x-middleware-request-x-vanblog-preview")).toBe(false);
  });

  it("redirects anonymous visitors of a private site to the admin login", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: false });
    const result = await proxy({
      method: "GET",
      url: "https://example.com/post/secret?x=1",
      nextUrl: new URL("https://example.com/post/secret?x=1"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toBe(
      "https://example.com/admin/user/login?return=%2Fpost%2Fsecret%3Fx%3D1",
    );
    expect(result.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  });

  it("serves logged-in visitors of a private site without shared caching", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: true });
    const result = await proxy({
      method: "GET",
      url: "https://example.com/post/secret",
      nextUrl: new URL("https://example.com/post/secret"),
      headers: new Headers({ cookie: "vanblog_token=good" }),
    } as any);

    expect(result.status).toBe(200);
    expect(result.headers.get("cdn-cache-control")).toBe("no-store");
    expect(result.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
  });

  it("does not gate Next internals and static files", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await proxy({
      method: "GET",
      url: "https://example.com/_next/static/chunk.js",
      nextUrl: new URL("https://example.com/_next/static/chunk.js"),
      headers: new Headers(),
    } as any);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("serves /sandbox/html-runner with strict isolated CSP and bypasses private-site redirect", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: false });
    const result = await proxy({
      method: "GET",
      url: "https://example.com/sandbox/html-runner",
      nextUrl: new URL("https://example.com/sandbox/html-runner"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(200);
    const csp = result.headers.get("content-security-policy") || "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("img-src data: blob:");
    expect(csp).toContain("font-src data:");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*(https:|blob:)/);
    expect(csp).not.toMatch(/img-src[^;]*https:/);
    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    expect(result.headers.get("cache-control")).toBe("no-store");

    const versionedResult = await proxy({
      method: "GET",
      url: `https://example.com${HTML_SANDBOX_RUNNER_URL}`,
      nextUrl: new URL(`https://example.com${HTML_SANDBOX_RUNNER_URL}`),
      headers: new Headers(),
    } as any);
    expect(versionedResult.headers.get("cache-control")).toBe(
      HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
    );

    const staleResult = await proxy({
      method: "GET",
      url: "https://example.com/sandbox/html-runner?v=stale",
      nextUrl: new URL("https://example.com/sandbox/html-runner?v=stale"),
      headers: new Headers(),
    } as any);
    expect(staleResult.headers.get("cache-control")).toBe("no-store");

    const homeResult = await proxy({
      method: "GET",
      url: "https://example.com/",
      nextUrl: new URL("https://example.com/"),
      headers: new Headers(),
    } as any);
    const homeCsp = homeResult.headers.get("content-security-policy") || "";
    expect(homeCsp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(homeCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it("serves /sandbox/html-host with deterministic sha256 CSP, versioned caching, and bypasses private-site redirect", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: false });
    const result = await proxy({
      method: "GET",
      url: "https://example.com/sandbox/html-host",
      nextUrl: new URL("https://example.com/sandbox/html-host"),
      headers: new Headers(),
    } as any);

    expect(result.status).toBe(200);
    const csp = result.headers.get("content-security-policy") || "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
    expect(csp).not.toMatch(/script-src[^;]*'nonce-/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("frame-src 'self'");
    expect(csp).not.toMatch(/frame-src[^;]*https:/);
    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    expect(result.headers.get("cache-control")).toBe("no-store");

    const versionedResult = await proxy({
      method: "GET",
      url: `https://example.com${HTML_SANDBOX_HOST_URL}`,
      nextUrl: new URL(`https://example.com${HTML_SANDBOX_HOST_URL}`),
      headers: new Headers(),
    } as any);
    expect(versionedResult.headers.get("cache-control")).toBe(
      HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
    );

    const staleResult = await proxy({
      method: "GET",
      url: "https://example.com/sandbox/html-host?v=stale",
      nextUrl: new URL("https://example.com/sandbox/html-host?v=stale"),
      headers: new Headers(),
    } as any);
    expect(staleResult.headers.get("cache-control")).toBe("no-store");
  });

  it("passes /og/* image routes directly through without login redirect or tracking query redirects", async () => {
    stubPrivateSiteAccess({ privateSite: true, allowed: false });
    const postOgRes = await proxy({
      method: "GET",
      url: "https://example.com/og/post/42?utm_source=x&v=abc12345",
      nextUrl: new URL("https://example.com/og/post/42?utm_source=x&v=abc12345"),
      headers: new Headers(),
    } as any);
    expect(postOgRes.status).toBe(200);
    expect(postOgRes.headers.get("x-middleware-next")).toBe("1");
    expect(postOgRes.headers.get("x-content-type-options")).toBe("nosniff");

    const seriesOgRes = await proxy({
      method: "GET",
      url: "https://example.com/og/series/rust-notes",
      nextUrl: new URL("https://example.com/og/series/rust-notes"),
      headers: new Headers(),
    } as any);
    expect(seriesOgRes.status).toBe(200);
    expect(seriesOgRes.headers.get("x-middleware-next")).toBe("1");
    expect(seriesOgRes.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

