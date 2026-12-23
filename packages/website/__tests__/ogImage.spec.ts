import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getStylePresetById } from "@vanblog/style-engine";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkGlyphCoverage,
  clearOgCacheForTests,
  OG_HEIGHT,
  OG_WIDTH,
  renderFallbackOgPng,
  renderOgPng,
} from "../utils/ogImage";
import { handleOgImageRoute } from "../utils/ogRouteHandler";

describe("offline sharp OG renderer and route handler", () => {
  beforeEach(() => {
    clearOgCacheForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders valid 1200x630 PNGs offline even without system Fontconfig files", async () => {
    const emptyFcDir = fs.mkdtempSync(path.join(os.tmpdir(), "vanblog-og-empty-fc-"));
    const prevFile = process.env.FONTCONFIG_FILE;
    const prevPath = process.env.FONTCONFIG_PATH;
    process.env.FONTCONFIG_FILE = path.join(emptyFcDir, "missing-fonts.conf");
    process.env.FONTCONFIG_PATH = emptyFcDir;

    try {
      const postBuf = await renderOgPng({
        discoverable: true,
        kind: "post",
        title: "离线 OG 图生成器：Sharp + 中文子集字体实战",
        summary: "在无 Fontconfig 依赖与无外网请求的条件下稳定生成 1200x630 PNG。",
        category: "Engineering",
        tags: ["sharp", "nextjs", "postgres"],
        author: "Alice",
        siteName: "Acme Notes",
        versionTag: "abc123def456",
      });

      const workBuf = await renderOgPng({
        discoverable: true,
        kind: "work",
        title: "Interactive Fluid Shader Lab",
        summary: "Real-time 2D Navier-Stokes simulation",
        tags: ["webgl"],
        siteName: "Acme Notes",
        versionTag: "work98765432",
      });

      const seriesBuf = await renderOgPng({
        discoverable: true,
        kind: "series",
        title: "分布式系统源码精读专栏",
        summary: "从 Raft 共识到 MVCC 事务隔离级别的体系化解读。",
        publishedCount: 8,
        siteName: "Acme Notes",
        versionTag: "ser11223344",
      });

      for (const buf of [postBuf, workBuf, seriesBuf]) {
        const meta = await sharp(buf).metadata();
        expect(meta.format).toBe("png");
        expect(meta.width).toBe(OG_WIDTH);
        expect(meta.height).toBe(OG_HEIGHT);
      }
    } finally {
      if (prevFile === undefined) delete process.env.FONTCONFIG_FILE;
      else process.env.FONTCONFIG_FILE = prevFile;
      if (prevPath === undefined) delete process.env.FONTCONFIG_PATH;
      else process.env.FONTCONFIG_PATH = prevPath;
      fs.rmSync(emptyFcDir, { recursive: true, force: true });
    }
  });

  it("checks cmap coverage, strips unsupported emojis, and falls back when ratio < 0.5", () => {
    const mixed = checkGlyphCoverage("🚀 启动 VanBlog 设计系统 🎉");
    expect(mixed.sanitized).toBe("启动 VanBlog 设计系统");
    expect(mixed.supported).toBeGreaterThan(8);
    expect(mixed.ratio).toBeGreaterThan(0.5);

    const mostlyUnsupported = checkGlyphCoverage("🚀🔥💡🎉🥳");
    expect(mostlyUnsupported.ratio).toBe(0);
    expect(mostlyUnsupported.sanitized).toBe("");
  });

  it("produces byte-identical fallback PNGs regardless of failed resource identity", async () => {
    const a = await renderFallbackOgPng("Acme Notes", "Engineering Blog");
    clearOgCacheForTests();
    const b = await renderFallbackOgPng("Acme Notes", "Engineering Blog");
    expect(Buffer.compare(a, b)).toBe(0);
  });

  it("renders distinct theme-matched PNGs when site styleConfig changes", async () => {
    const editorial = getStylePresetById("editorial-print")!.config;
    const tokyo = getStylePresetById("tokyo-night")!.config;

    const postLight = await renderOgPng({
      discoverable: true,
      kind: "post",
      title: "Theme Linked OG Image",
      summary: "Matches active preset palette and surface motif.",
      category: "Design",
      tags: ["theme"],
      author: "Alice",
      siteName: "Acme Notes",
      styleConfig: editorial,
      versionTag: "same-ver",
    });
    const postDark = await renderOgPng({
      discoverable: true,
      kind: "post",
      title: "Theme Linked OG Image",
      summary: "Matches active preset palette and surface motif.",
      category: "Design",
      tags: ["theme"],
      author: "Alice",
      siteName: "Acme Notes",
      styleConfig: tokyo,
      versionTag: "same-ver",
    });
    expect(Buffer.compare(postLight, postDark)).not.toBe(0);

    const fbLight = await renderFallbackOgPng("Acme Notes", "Journal", editorial);
    const fbDark = await renderFallbackOgPng("Acme Notes", "Journal", tokyo);
    expect(Buffer.compare(fbLight, fbDark)).not.toBe(0);
  });

  it("fetches backend OG metadata anonymously without internal secret headers and sets cache/security headers", async () => {
    const fetchMock = vi.fn(async (_url: any, init: any) => {
      expect(init?.headers?.["x-vanblog-internal-token"]).toBeUndefined();
      expect(init?.cache).toBe("no-store");
      return {
        ok: true,
        json: async () => ({
          statusCode: 200,
          data: {
            discoverable: true,
            kind: "post",
            id: 42,
            pathname: "public-post",
            title: "Public Post Title",
            summary: "Clean excerpt",
            category: "Tech",
            tags: ["ts"],
            author: "Alice",
            updatedAt: "2026-12-15T00:00:00.000Z",
            siteName: "Acme Notes",
            siteDesc: "Notes",
            versionTag: "ver123456789",
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const firstRes = await handleOgImageRoute(
      { headers: new Headers() } as any,
      { kind: "post", rawParam: "public-post" },
    );
    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get("content-type")).toBe("image/png");
    expect(firstRes.headers.get("cache-control")).toContain("public");
    expect(firstRes.headers.get("cache-tag")).toContain("og-public");
    expect(firstRes.headers.get("cache-tag")).toContain("og-post:42");
    expect(firstRes.headers.get("cache-tag")).toContain("og-post:public-post");
    expect(firstRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(firstRes.headers.get("etag")).toBe('"og-ver123456789"');

    const bodyBuf = Buffer.from(await firstRes.arrayBuffer());
    const meta = await sharp(bodyBuf).metadata();
    expect(meta.width).toBe(OG_WIDTH);
    expect(meta.height).toBe(OG_HEIGHT);

    const notModifiedRes = await handleOgImageRoute(
      { headers: new Headers({ "if-none-match": '"og-ver123456789"' }) } as any,
      { kind: "post", rawParam: "public-post" },
    );
    expect(notModifiedRes.status).toBe(304);
  });

  it("returns private no-store noindex fallback PNG when resource is non-discoverable or upstream returns 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          statusCode: 200,
          data: {
            discoverable: false,
            kind: "fallback",
            siteName: "Acme Notes",
            siteDesc: "Protected",
          },
        }),
      })),
    );

    const hiddenRes = await handleOgImageRoute(
      { headers: new Headers() } as any,
      { kind: "post", rawParam: "hidden-post" },
    );
    expect(hiddenRes.status).toBe(200);
    expect(hiddenRes.headers.get("content-type")).toBe("image/png");
    expect(hiddenRes.headers.get("cache-control")).toBe("private, no-store");
    expect(hiddenRes.headers.get("cdn-cache-control")).toBe("no-store");
    expect(hiddenRes.headers.get("x-robots-tag")).toBe("noindex");
    expect(hiddenRes.headers.get("x-content-type-options")).toBe("nosniff");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 401,
      })),
    );
    const privateSiteRes = await handleOgImageRoute(
      { headers: new Headers() } as any,
      { kind: "series", rawParam: "private-series" },
    );
    expect(privateSiteRes.status).toBe(200);
    expect(privateSiteRes.headers.get("cache-control")).toBe("private, no-store");
    expect(privateSiteRes.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("never rejects or 500s under 40 concurrent cold-cache requests when the render queue saturates", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: any) => {
        const suffix = String(url).split("/").pop() || "0";
        return {
          ok: true,
          json: async () => ({
            statusCode: 200,
            data: {
              discoverable: true,
              kind: "post",
              id: Number(suffix) || 1,
              pathname: `cold-post-${suffix}`,
              title: `Concurrent Cold OG Post ${suffix}`,
              summary: `Testing queue saturation isolation on request ${suffix}`,
              category: "Concurrency",
              tags: ["perf"],
              author: "Tester",
              updatedAt: "2026-12-15T00:00:00.000Z",
              siteName: "Acme Notes",
              siteDesc: "Notes",
              versionTag: `conc-${suffix}`,
            },
          }),
        };
      }),
    );

    const results = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        handleOgImageRoute(
          { headers: new Headers() } as any,
          { kind: "post", rawParam: String(index + 1) },
        ),
      ),
    );

    expect(results).toHaveLength(40);
    let fallbackCount = 0;
    let publicCount = 0;
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const cc = res.headers.get("cache-control") || "";
      if (cc === "private, no-store") {
        fallbackCount += 1;
        expect(res.headers.get("x-robots-tag")).toBe("noindex");
      } else {
        publicCount += 1;
        expect(cc).toContain("public");
      }
      const buf = Buffer.from(await res.arrayBuffer());
      expect(buf.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      const meta = await sharp(buf).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width).toBe(OG_WIDTH);
      expect(meta.height).toBe(OG_HEIGHT);
    }
    expect(publicCount).toBeGreaterThan(0);
    expect(fallbackCount).toBeGreaterThan(0);
  });
});
