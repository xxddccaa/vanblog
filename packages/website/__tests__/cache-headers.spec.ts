import { describe, expect, it } from "vitest";

const nextConfig = require("../next.config.js");

const expectListingHeaders = (headers: any[]) =>
  expect(headers).toEqual(
    expect.arrayContaining([
      { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      {
        key: "CDN-Cache-Control",
        value: "public, s-maxage=3600, stale-while-revalidate=86400",
      },
      {
        key: "Cloudflare-CDN-Cache-Control",
        value: "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    ]),
  );

const expectStableHeaders = (headers: any[]) =>
  expect(headers).toEqual(
    expect.arrayContaining([
      { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      {
        key: "CDN-Cache-Control",
        value: "public, s-maxage=604800, stale-while-revalidate=86400",
      },
      {
        key: "Cloudflare-CDN-Cache-Control",
        value: "public, s-maxage=604800, stale-while-revalidate=86400",
      },
    ]),
  );

const expectThemeVary = (headers: any[]) =>
  expect(headers).toEqual(
    expect.arrayContaining([{ key: "Vary", value: "x-vanblog-theme" }]),
  );

describe("website cache headers", () => {
  it("uses explicit Cloudflare-oriented cache rules for stable, archive, listing, and dynamic public HTML", async () => {
    const rules = await nextConfig.headers();

    const postRule = rules.find((rule: any) => rule.source === "/post/:path*");
    const aboutRule = rules.find((rule: any) => rule.source === "/(about|link)");
    const customPageRule = rules.find((rule: any) => rule.source === "/c/:path*");
    const homeRule = rules.find((rule: any) => rule.source === "/");
    const archiveRule = rules.find((rule: any) => rule.source === "/archive");
    const archiveWildcardRule = rules.find((rule: any) => rule.source === "/archive/:path*");
    const archiveMonthRule = rules.find((rule: any) => rule.source === "/archive/:year/:month");
    const categoryRule = rules.find((rule: any) => rule.source === "/category/:path*");
    const categoryMonthRule = rules.find(
      (rule: any) => rule.source === "/category/:category/archive/:year/:month",
    );
    const tagRule = rules.find((rule: any) => rule.source === "/tag/:path*");
    const tagMonthRule = rules.find((rule: any) => rule.source === "/tag/:tag/archive/:year/:month");
    const timelineRule = rules.find((rule: any) => rule.source === "/timeline");
    const seriesRule = rules.find((rule: any) => rule.source === "/series");
    const seriesDetailRule = rules.find((rule: any) => rule.source === "/series/:path*");
    const dynamicRule = rules.find((rule: any) => rule.source === "/(moment|nav)");
    const nextStaticRule = rules.find((rule: any) => rule.source === "/_next/static/:path*");
    const fixedAssetRule = rules.find(
      (rule: any) =>
        rule.source ===
        "/:path(background.svg|favicon.ico|logo.svg|markdown.css|more.png|yly_tools_logo.png)",
    );
    expect(rules.some((rule: any) => String(rule.source || "").includes("robots.txt"))).toBe(false);

    expectStableHeaders(postRule.headers);
    expectThemeVary(postRule.headers);
    expect(aboutRule.headers).toEqual(postRule.headers);
    expect(customPageRule.headers).toEqual(postRule.headers);
    expect(postRule.headers).toEqual(
      expect.arrayContaining([{ key: "Cache-Tag", value: "html-public,html-post" }]),
    );

    expectListingHeaders(homeRule.headers);
    expectThemeVary(homeRule.headers);
    expect(homeRule.headers).toEqual(
      expect.arrayContaining([{ key: "Cache-Tag", value: "html-public,html-listing,home" }]),
    );

    for (const rule of [
      archiveRule,
      archiveWildcardRule,
      categoryRule,
      tagRule,
      timelineRule,
      seriesRule,
      seriesDetailRule,
    ]) {
      expectListingHeaders(rule.headers);
      expectThemeVary(rule.headers);
      expect(rule.headers).toEqual(
        expect.arrayContaining([{ key: "Cache-Tag", value: expect.stringContaining("html-listing") }]),
      );
    }
    expect(seriesRule.headers).toEqual(
      expect.arrayContaining([{ key: "Cache-Tag", value: "html-public,html-listing,html-series" }]),
    );
    expect(seriesDetailRule.headers).toEqual(seriesRule.headers);

    for (const rule of [archiveMonthRule, categoryMonthRule, tagMonthRule]) {
      expectStableHeaders(rule.headers);
      expectThemeVary(rule.headers);
      expect(rule.headers).toEqual(
        expect.arrayContaining([{ key: "Cache-Tag", value: "html-public,html-post,archive-month" }]),
      );
    }

    expect(dynamicRule.headers).toEqual(
      expect.arrayContaining([
        { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        { key: "Cache-Tag", value: "html-public,html-dynamic" },
        {
          key: "CDN-Cache-Control",
          value: "public, s-maxage=300, stale-while-revalidate=600",
        },
        {
          key: "Cloudflare-CDN-Cache-Control",
          value: "public, s-maxage=300, stale-while-revalidate=600",
        },
        { key: "Vary", value: "x-vanblog-theme" },
      ]),
    );
    expect(nextStaticRule.headers).toEqual([
      {
        key: "Cache-Control",
        value: "public, max-age=31536000, immutable",
      },
    ]);
    expect(fixedAssetRule.headers).toEqual(
      expect.arrayContaining([
        {
          key: "Cache-Control",
          value: "public, max-age=0, must-revalidate",
        },
        {
          key: "CDN-Cache-Control",
          value: "public, s-maxage=86400, stale-while-revalidate=86400",
        },
        {
          key: "Cloudflare-CDN-Cache-Control",
          value: "public, s-maxage=86400, stale-while-revalidate=86400",
        },
      ]),
    );
    expect(fixedAssetRule.headers.map((header: any) => header.key)).not.toContain("Cache-Tag");
    expect(fixedAssetRule.headers.map((header: any) => header.key)).not.toContain("Vary");
  });

  it("redirects legacy paginated routes to archive or summary entry pages", async () => {
    const redirects = await nextConfig.redirects();

    expect(redirects).toEqual(
      expect.arrayContaining([
        { source: "/page/:path*", destination: "/archive", permanent: true },
        {
          source: "/category/:category/page/:path*",
          destination: "/category/:category",
          permanent: true,
        },
        {
          source: "/tag/:tag/page/:path*",
          destination: "/tag/:tag",
          permanent: true,
        },
      ]),
    );
  });

  it("does not rely on surrogate-control for public caching", async () => {
    const rules = await nextConfig.headers();
    const keys = rules.flatMap((rule: any) => rule.headers.map((header: any) => header.key));

    expect(keys).not.toContain("Surrogate-Control");
    expect(keys).toContain("Cloudflare-CDN-Cache-Control");
    expect(keys).not.toContain("Set-Cookie");
    expect(keys).toContain("Vary");
  });

  it("disables immutable caching on /_next/static assets in development mode", async () => {
    const configPath = require.resolve("../next.config.js");
    const prevEnv = process.env.NODE_ENV;
    delete require.cache[configPath];

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      const devConfig = require("../next.config.js");
      const devRules = await devConfig.headers();
      const nextStaticDevRule = devRules.find((rule: any) => rule.source === "/_next/static/:path*");

      expect(nextStaticDevRule.headers).toEqual([
        {
          key: "Cache-Control",
          value: "no-store, must-revalidate",
        },
      ]);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      delete require.cache[configPath];
    }
  });

  it("assigns a dev deploymentId only in development mode when NEXT_DEPLOYMENT_ID is unset", () => {
    const configPath = require.resolve("../next.config.js");
    const prevEnv = process.env.NODE_ENV;
    const prevDplId = process.env.NEXT_DEPLOYMENT_ID;
    delete process.env.NEXT_DEPLOYMENT_ID;
    delete require.cache[configPath];

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      const devConfig = require("../next.config.js");
      expect(devConfig.deploymentId).toBe("dev-nocache-1");

      delete require.cache[configPath];
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      const prodConfig = require("../next.config.js");
      expect(prodConfig.deploymentId).toBeUndefined();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      if (prevDplId === undefined) {
        delete process.env.NEXT_DEPLOYMENT_ID;
      } else {
        process.env.NEXT_DEPLOYMENT_ID = prevDplId;
      }
      delete require.cache[configPath];
    }
  });

  it("tags /works with html-public,html-listing,html-works and Vary x-vanblog-theme", async () => {
    const nextConfig = require("../next.config.js");
    const rules = await nextConfig.headers();
    const worksRule = rules.find((rule: any) => rule.source === "/works");
    expect(worksRule).toBeTruthy();
    expect(worksRule.headers).toEqual(
      expect.arrayContaining([
        { key: "Cache-Tag", value: "html-public,html-listing,html-works" },
        { key: "Vary", value: "x-vanblog-theme" },
      ]),
    );
  });
});
