import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy";
import {
  buildPrivateSiteLoginPath,
  checkPrivateSiteAccess,
  getPrivateSiteGateCacheKeys,
  isPrivateSitePagePath,
  resetPrivateSiteGateCache,
} from "../utils/privateSiteGate";

const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

describe("private site gate", () => {
  beforeEach(() => {
    resetPrivateSiteGateCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    "/post/node.js",
    "/post/v2.0",
    "/post/report.png",
    "/tag/Next.js",
    "/category/v1.0",
    "/series/next.js",
    "/archive/2026.01",
    "/c/tool.js",
    "/preview/theme.css",
    "//post/node.js",
    "/%70ost/node.js",
    "/%2fpost/node.js",
    "/%5cpost/node.js",
    "/%2f%2fpost/node.js",
    "/%2f%5cpost/node.js",
    "/\\post/node.js",
    "/post/node.js%3f.js",
    "/post/node.js%23.js",
    "/post/node.js%00.js",
    "/fonts/../post/node.js",
    "/post/%ZZ",
    "/release.v2",
    "/admin-secret",
    "/favicon.ico/",
  ])("keeps %s gated on a private site", (pathname) => {
    expect(isPrivateSitePagePath(pathname)).toBe(true);
  });

  it.each([
    "/_next/static/chunk.js",
    "/api/public/private-site/access",
    "/admin",
    "/admin/user/login",
    "/og",
    "/og/post/42",
    "/sandbox/html-runner",
    "/sandbox/html-host",
    "/favicon.ico",
    "/logo.svg",
    "/more.png",
    "/markdown.css",
    "/robots.txt",
    "/feed.xml",
    "/app.js",
    "/app.js.map",
    "/fonts/inter.woff2",
    "/fonts/og/og-cjk-sans.ttf",
    "/fonts/og/og-cjk-sans.cmap.json",
    "/assets/cover.webp",
    "/assets/photo.jpg",
    "/assets/photo.jpeg",
  ])("exempts %s from the private site page gate", (pathname) => {
    expect(isPrivateSitePagePath(pathname)).toBe(false);
  });

  it("fails closed with 503 when the cold-start probe fails or times out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("timeout");
      }),
    );

    const access = await checkPrivateSiteAccess("");
    expect(access).toEqual({
      privateSite: true,
      allowed: false,
      unavailable: true,
    });

    const response = await proxy({
      method: "GET",
      url: "https://example.com/post/node.js",
      nextUrl: new URL("https://example.com/post/node.js"),
      headers: new Headers(),
    } as any);

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
    expect(response.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");

    // Once the API recovers, subsequent requests succeed normally.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ statusCode: 200, data: { privateSite: true, allowed: false } }),
      })),
    );
    const recovered = await proxy({
      method: "GET",
      url: "https://example.com/post/node.js",
      nextUrl: new URL("https://example.com/post/node.js"),
      headers: new Headers(),
    } as any);
    expect(recovered.status).toBe(307);
  });

  it("hashes session tokens with SHA-256 and isolates valid sessions from invalid cookie floods", async () => {
    const adminToken = "super-secret-admin-token";
    const expectedAdminKey = `tok:${await sha256Hex(adminToken)}`;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      const token = headers?.token;
      return {
        ok: true,
        json: async () => ({
          statusCode: 200,
          data: {
            privateSite: true,
            allowed: token === adminToken,
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const adminResult = await checkPrivateSiteAccess(adminToken);
    expect(adminResult).toEqual({ privateSite: true, allowed: true });

    // Flood over the deny cache capacity with distinct invalid cookies.
    for (let i = 0; i < 1_050; i += 1) {
      const res = await checkPrivateSiteAccess(`invalid-token-${i}`);
      expect(res).toEqual({ privateSite: true, allowed: false });
    }

    const keys = getPrivateSiteGateCacheKeys();
    expect(keys.allowedKeys).toEqual([expectedAdminKey]);
    expect(keys.allowedKeys).not.toContain(adminToken);
    expect(keys.deniedKeys.length).toBe(1_000);
    expect(keys.deniedKeys).not.toContain("invalid-token-0");
    expect(keys.deniedKeys).not.toContain("invalid-token-1049");

    // Admin session must remain a cache hit without hitting the backend again.
    const callsBeforeRecheck = fetchMock.mock.calls.length;
    const recheck = await checkPrivateSiteAccess(adminToken);
    expect(recheck).toEqual({ privateSite: true, allowed: true });
    expect(fetchMock.mock.calls.length).toBe(callsBeforeRecheck);
  });

  it("evicts allow cache entries with LRU ordering at the cap", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ statusCode: 200, data: { privateSite: true, allowed: true } }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < 256; i += 1) {
      await checkPrivateSiteAccess(`valid-${i}`);
    }
    // Touch valid-0 so valid-1 becomes the least recently used entry.
    await checkPrivateSiteAccess("valid-0");
    await checkPrivateSiteAccess("valid-256");

    const keys = getPrivateSiteGateCacheKeys();
    const key0 = `tok:${await sha256Hex("valid-0")}`;
    const key1 = `tok:${await sha256Hex("valid-1")}`;
    const key256 = `tok:${await sha256Hex("valid-256")}`;
    expect(keys.allowedKeys.length).toBe(256);
    expect(keys.allowedKeys).toContain(key0);
    expect(keys.allowedKeys).toContain(key256);
    expect(keys.allowedKeys).not.toContain(key1);
  });

  it("rejects backslashes, control chars, and cross-origin targets in buildPrivateSiteLoginPath", () => {
    expect(buildPrivateSiteLoginPath("/post/hello", "?page=2")).toBe(
      `/admin/user/login?return=${encodeURIComponent("/post/hello?page=2")}`,
    );
    for (const [pathname, search] of [
      ["//evil.example", ""],
      ["/\\evil.example", ""],
      ["/post/a\\b", ""],
      ["/post/a\r\nSet-Cookie:x=1", ""],
      ["/post/a\u0000b", ""],
      ["/post/a\tb", ""],
      ["/post/a\u007fb", ""],
      ["https://evil.example/path", ""],
      ["post/relative", ""],
    ]) {
      expect(buildPrivateSiteLoginPath(pathname, search), `${pathname}${search}`).toBe(
        `/admin/user/login?return=${encodeURIComponent("/")}`,
      );
    }
  });

  it("re-validates private site status after FLAG_TTL_MS expires instead of serving stale cached allow entries", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ statusCode: 200, data: { privateSite: true, allowed: true } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ statusCode: 200, data: { privateSite: true, allowed: false } }),
        });
      vi.stubGlobal("fetch", fetchMock);

      expect(await checkPrivateSiteAccess("session-token")).toEqual({
        privateSite: true,
        allowed: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Within FLAG_TTL_MS (5s), the cached allow entry is reused.
      vi.advanceTimersByTime(4_000);
      expect(await checkPrivateSiteAccess("session-token")).toEqual({
        privateSite: true,
        allowed: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // After FLAG_TTL_MS (5s), the gate must re-query even though ALLOWED_TTL_MS is 30s.
      vi.advanceTimersByTime(2_000);
      expect(await checkPrivateSiteAccess("session-token")).toEqual({
        privateSite: true,
        allowed: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps unexpired allowed sessions and returns unavailable for uncached requests on transient refresh failure", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ statusCode: 200, data: { privateSite: true, allowed: true } }),
        })
        .mockRejectedValue(new Error("transient outage"));
      vi.stubGlobal("fetch", fetchMock);

      expect(await checkPrivateSiteAccess("admin-session")).toEqual({
        privateSite: true,
        allowed: true,
      });

      // FLAG_TTL_MS (5s) expires, but ALLOWED_TTL_MS (30s) is still valid.
      vi.advanceTimersByTime(6_000);
      expect(await checkPrivateSiteAccess("admin-session")).toEqual({
        privateSite: true,
        allowed: true,
      });
      expect(await checkPrivateSiteAccess("unknown-session")).toEqual({
        privateSite: true,
        allowed: false,
        unavailable: true,
      });

      // Once ALLOWED_TTL_MS (30s) also expires, fail closed with unavailable: true.
      vi.advanceTimersByTime(25_000);
      expect(await checkPrivateSiteAccess("admin-session")).toEqual({
        privateSite: true,
        allowed: false,
        unavailable: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
