import { describe, expect, it } from "vitest";

import { getLayoutProps } from "../utils/getLayoutProps";

describe("getLayoutProps", () => {
  it("normalizes the public moment menu label to 动态", () => {
    const layoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [
        { id: 1, name: "首页", value: "/", level: 0 },
        { id: 5, name: "个人动态", value: "/moment", level: 0 },
      ],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any);

    expect(layoutProps.menus.find((item) => item.value === "/moment")?.name).toBe("动态");
  });

  it("maps legacy auto default theme settings to dark", () => {
    const layoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
          defaultTheme: "auto",
        },
      },
    } as any);

    expect(layoutProps.defaultTheme).toBe("dark");
  });

  it("defaults article width mode to standard and preserves explicit width modes", () => {
    const defaultLayoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any);

    const ultraWideLayoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
          articleWidthMode: "ultraWide",
        },
      },
    } as any);

    const fullLayoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
          articleWidthMode: "full",
        },
      },
    } as any);

    expect(defaultLayoutProps.articleWidthMode).toBe("standard");
    expect(ultraWideLayoutProps.articleWidthMode).toBe("ultraWide");
    expect(fullLayoutProps.articleWidthMode).toBe("full");
  });

  it("defaults front card surface colors and preserves explicit overrides", () => {
    const defaultLayoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any);

    const customLayoutProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
          frontCardBackgroundColor: "#f5fbff",
          frontCardBackgroundColorDark: "#15314d",
        },
      },
    } as any);

    expect(defaultLayoutProps.frontCardBackgroundColor).toBe("#ffffff");
    expect(defaultLayoutProps.frontCardBackgroundColorDark).toBe("#111315");
    expect(customLayoutProps.frontCardBackgroundColor).toBe("#f5fbff");
    expect(customLayoutProps.frontCardBackgroundColorDark).toBe("#15314d");
  });

  it("hides the RSS button unless both server RSS feeds and siteInfo.showRSS are enabled", () => {
    const baseMeta = {
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any;

    expect(getLayoutProps(baseMeta).showRSS).toBe("false");
    expect(
      getLayoutProps({
        ...baseMeta,
        meta: {
          ...baseMeta.meta,
          siteInfo: { ...baseMeta.meta.siteInfo, showRSS: "true" },
        },
      }).showRSS,
    ).toBe("false");
    expect(
      getLayoutProps({
        ...baseMeta,
        rssEnabled: true,
        meta: {
          ...baseMeta.meta,
          siteInfo: { ...baseMeta.meta.siteInfo, showRSS: "true" },
        },
      }).showRSS,
    ).toBe("true");
  });

  it("falls back layoutProps.favicon to authorLogo then siteLogo then /logo.svg when unset or self-looping", () => {
    const withAuthorLogo = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "",
          authorLogo: "/static/img/my-avatar.webp",
          siteLogo: "/static/img/my-site.webp",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any);
    expect(withAuthorLogo.favicon).toBe("/static/img/my-avatar.webp");

    const withLoopFavicon = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          authorLogo: "",
          siteLogo: "/static/img/my-site.webp",
          siteName: "VanBlog",
          siteDesc: "Cache-first blog",
        },
      },
    } as any);
    expect(withLoopFavicon.favicon).toBe("/static/img/my-site.webp");
  });

  it("normalizes explicit styleConfig and falls back to Observatory defaults when omitted", () => {
    const defaultProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Blog",
        },
      },
    } as any);

    expect(defaultProps.styleConfig.presetId).toBe("observatory");
    expect(defaultProps.styleConfig.lightPaletteId).toBe("observatory-light");
    expect(defaultProps.styleConfig.darkPaletteId).toBe("observatory-dark");

    const customProps = getLayoutProps({
      version: "1.2.0",
      tags: [],
      totalArticles: 0,
      totalWordCount: 0,
      menus: [],
      meta: {
        categories: [],
        socials: [],
        siteInfo: {
          favicon: "/favicon.ico",
          siteName: "VanBlog",
          siteDesc: "Blog",
          styleConfig: {
            version: 1,
            presetId: "geek-terminal",
            defaultMode: "dark",
            visitorSwitch: "locked",
            lightPaletteId: "warm-ink",
            darkPaletteId: "obsidian-emerald",
            surfaceId: "crisp",
            surface: {
              radius: "sm",
              elevation: "subtle",
              typography: "sans-editorial",
              density: "comfortable",
            },
            layout: {
              home: "classic-sidebar",
              post: "with-toc",
              navbar: "solid",
            },
          },
        },
      },
    } as any);

    expect(customProps.defaultTheme).toBe("dark");
    expect(customProps.styleConfig.visitorSwitch).toBe("locked");
    expect(customProps.styleConfig.darkPaletteId).toBe("obsidian-emerald");
  });
});
