import { describe, expect, it, vi } from "vitest";
import type { PublicMetaProp } from "../api/getAllData";
import type { Article } from "../types/article";
import {
  buildArticleJsonLd,
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
  buildPostMetadata,
  buildProfilePageJsonLd,
  buildSiteMetadata,
  buildWebsiteJsonLd,
  extractFirstPublicImage,
  resolvePublicFavicon,
  safeDecodeRouteParam,
  serializeJsonLd,
  stripMarkdownToPlainText,
} from "../utils/seoMetadata";

const createPublicMeta = (
  overrides: Partial<PublicMetaProp["meta"]["siteInfo"]> = {},
): PublicMetaProp => ({
  version: "2.1.2",
  rssEnabled: false,
  tags: ["typescript", "nextjs"],
  totalArticles: 12,
  totalWordCount: 8400,
  menus: [],
  meta: {
    links: [],
    socials: [],
    rewards: [],
    categories: ["Engineering"],
    about: { updatedAt: "2026-01-01T00:00:00.000Z", content: "About" },
    siteInfo: {
      author: "Alice",
      authorDesc: "Systems writer",
      authorLogo: "/logo.svg",
      siteLogo: "/logo.svg",
      favicon: "",
      siteName: "Acme Notes",
      siteDesc: "Engineering notes on distributed systems",
      copyrightAggreement: "BY-NC-SA",
      beianNumber: "",
      beianUrl: "",
      gaBeianNumber: "",
      gaBeianUrl: "",
      gaBeianLogoUrl: "",
      payAliPay: "",
      payWechat: "",
      since: "2024-01-01T00:00:00.000Z",
      baseUrl: "https://blog.example.com/",
      enableComment: "true",
      showDonateInfo: "true",
      showFriends: "true",
      showAdminButton: "true",
      defaultTheme: "dark",
      enableCustomizing: "true",
      showCopyRight: "true",
      showDonateButton: "true",
      showRSS: "false",
      openArticleLinksInNewWindow: "false",
      showExpirationReminder: "true",
      showEditButton: "true",
      privateSite: "false",
      ...overrides,
    },
  },
});

const createArticle = (overrides: Partial<Article> = {}): Article => ({
  id: 42,
  pathname: "ssr-metadata-guide",
  title: "SSR Metadata Guide",
  category: "Engineering",
  categories: ["Engineering"],
  tags: ["nextjs", "seo"],
  createdAt: "2026-05-01T10:00:00.000Z",
  updatedAt: "2026-05-02T12:00:00.000Z",
  private: false,
  author: "Alice",
  content: [
    "# Heading One",
    "",
    "Here is `inlineCode()` and a [link text](https://example.org).",
    "",
    "![Cover](https://cdn.example.com/cover.png)",
    "",
    "```ts",
    "const secretInCode = 'ignore';",
    "```",
  ].join("\n"),
  ...overrides,
});

describe("seoMetadata helpers", () => {
  it("builds default site metadata with favicon fallback, canonical URL, OpenGraph, Twitter, and WebSite JSON-LD", () => {
    const publicMeta = createPublicMeta();
    const metadata = buildSiteMetadata(publicMeta, { pathname: "/" });

    expect(metadata.metadataBase?.toString()).toBe("https://blog.example.com/");
    expect(metadata.title).toBe("Acme Notes");
    expect(metadata.description).toBe("Engineering notes on distributed systems");
    expect(metadata.icons).toEqual({
      icon: "/logo.svg",
      shortcut: "/logo.svg",
    });
    expect(metadata.alternates?.canonical).toBe("https://blog.example.com/");
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.openGraph).toMatchObject({
      type: "website",
      siteName: "Acme Notes",
      title: "Acme Notes",
      url: "https://blog.example.com/",
      images: [{ url: "https://blog.example.com/logo.svg" }],
    });
    expect(metadata.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Acme Notes",
      images: ["https://blog.example.com/logo.svg"],
    });

    const jsonLd = buildWebsiteJsonLd(publicMeta);
    expect(jsonLd).toMatchObject({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Acme Notes",
      url: "https://blog.example.com",
    });
  });

  it("extracts excerpt, first public image, article OG tags, and escapes JSON-LD safely", () => {
    const publicMeta = createPublicMeta();
    const article = createArticle({ title: "Using </script> safely" });

    expect(extractFirstPublicImage("![data](data:image/png;base64,aaa) ![ok](/static/a.webp)")).toBe(
      "/static/a.webp",
    );
    expect(extractFirstPublicImage("![bad](/\\evil.example/a.png) ![ok](/static/b.webp)")).toBe(
      "/static/b.webp",
    );
    expect(stripMarkdownToPlainText("## Intro\n\nHello **world** `code` [docs](https://a.test)")).toBe(
      "Intro Hello world code docs",
    );
    expect(stripMarkdownToPlainText("ab😀cd", 4)).toBe("ab😀…");

    const metadata = buildPostMetadata(publicMeta, article);
    expect(metadata.title).toBe("Using </script> safely - Acme Notes");
    expect(metadata.description).toContain("Heading One Here is inlineCode() and a link text.");
    expect(metadata.description).not.toContain("secretInCode");
    expect(metadata.alternates?.canonical).toBe(
      "https://blog.example.com/post/ssr-metadata-guide",
    );
    expect(metadata.openGraph).toMatchObject({
      type: "article",
      url: "https://blog.example.com/post/ssr-metadata-guide",
      publishedTime: "2026-05-01T10:00:00.000Z",
      modifiedTime: "2026-05-02T12:00:00.000Z",
      authors: ["Alice"],
      tags: ["nextjs", "seo"],
      images: [{ url: "https://cdn.example.com/cover.png" }],
    });

    const articleJsonLd = buildArticleJsonLd(publicMeta, article);
    expect(articleJsonLd).toMatchObject({
      "@type": "BlogPosting",
      headline: "Using </script> safely",
      image: ["https://cdn.example.com/cover.png"],
    });
    expect(serializeJsonLd(articleJsonLd!)).not.toContain("</script>");
    expect(serializeJsonLd(articleJsonLd!)).toContain("\\u003c/script>");
  });

  it("does not leak private article body text, inline images, or JSON-LD", () => {
    const publicMeta = createPublicMeta();
    const privateArticle = createArticle({
      private: true,
      content: "TOP SECRET CONTENT ![leak](https://evil.example.com/secret.png)",
    });

    const metadata = buildPostMetadata(publicMeta, privateArticle);
    expect(metadata.description).toBe("Engineering notes on distributed systems");
    expect(metadata.openGraph?.images).toEqual([{ url: "https://blog.example.com/logo.svg" }]);
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(buildArticleJsonLd(publicMeta, privateArticle)).toBeNull();
  });

  it("disables indexing and JSON-LD in privateSite mode", () => {
    const privateMeta = createPublicMeta({ privateSite: "true" });
    const article = createArticle({
      content: "Private site body ![img](https://cdn.example.com/x.png)",
    });

    const siteMetadata = buildSiteMetadata(privateMeta, { pathname: "/" });
    expect(siteMetadata.robots).toEqual({ index: false, follow: false });

    const postMetadata = buildPostMetadata(privateMeta, article);
    expect(postMetadata.robots).toEqual({ index: false, follow: false });
    expect(postMetadata.description).toBe("Engineering notes on distributed systems");
    expect(postMetadata.openGraph?.images).toEqual([{ url: "https://blog.example.com/logo.svg" }]);
    expect(buildWebsiteJsonLd(privateMeta)).toBeNull();
    expect(buildArticleJsonLd(privateMeta, article)).toBeNull();
  });

  it("strips multi-backtick, tilde, blockquote, and list-nested fences from SEO text and public images", () => {
    const publicMeta = createPublicMeta();
    const markdown = [
      "Prose intro for metadata.",
      "",
      '````html-preview title="Outer Widget"',
      "```html",
      '<img src="https://evil.example.com/four-backtick.png" />',
      "const secretFourBacktick = true;",
      "```",
      "<script>const leakFourBacktick = 'secret';</script>",
      "````",
      "",
      '> ~~~html-preview title="https://evil.example.com/title.png"',
      '> ![fenced-md](https://evil.example.com/quoted.png)',
      "> <script>const leakQuoted = 'secret';</script>",
      "> ~~~",
      "",
      '- ~~~html-preview title="List Demo"',
      '  <img src="https://evil.example.com/list.png" />',
      "  ~~~",
      "",
      "![Real Hero](https://cdn.example.com/real-hero.webp)",
    ].join("\n");

    const plainText = stripMarkdownToPlainText(markdown, 300);
    expect(plainText).toContain("Prose intro for metadata.");
    expect(plainText).toContain("Outer Widget");
    expect(plainText).not.toContain("secretFourBacktick");
    expect(plainText).not.toContain("leakFourBacktick");
    expect(plainText).not.toContain("leakQuoted");
    expect(plainText).not.toContain("evil.example.com/list.png");

    expect(extractFirstPublicImage(markdown)).toBe("https://cdn.example.com/real-hero.webp");

    const fencedOnly = [
      "````html-preview",
      "![hidden](https://evil.example.com/hidden-a.png)",
      "````",
      '> ~~~html-preview title="![](https://evil.example.com/hidden-b.png)"',
      '> <img src="https://evil.example.com/hidden-c.png" />',
      "> ~~~",
    ].join("\n");
    expect(extractFirstPublicImage(fencedOnly)).toBeUndefined();

    const article = createArticle({ content: markdown });
    const postMetadata = buildPostMetadata(publicMeta, article);
    expect(postMetadata.description).not.toContain("leakFourBacktick");
    expect(postMetadata.openGraph?.images).toEqual([
      { url: "https://cdn.example.com/real-hero.webp" },
    ]);
    const articleJsonLd = buildArticleJsonLd(publicMeta, article);
    expect(articleJsonLd?.image).toEqual(["https://cdn.example.com/real-hero.webp"]);
  });

  it("builds named route metadata and safely decodes malformed route params", () => {
    const publicMeta = createPublicMeta();
    expect(safeDecodeRouteParam("%E7%B3%BB%E7%BB%9F")).toBe("系统");
    expect(safeDecodeRouteParam("%zz")).toBe("%zz");

    const metadata = buildNamedPageMetadata(publicMeta, "系统 - 分类", "/category/%E7%B3%BB%E7%BB%9F");
    expect(metadata.title).toBe("系统 - 分类 - Acme Notes");
    expect(metadata.alternates?.canonical).toBe(
      "https://blog.example.com/category/%E7%B3%BB%E7%BB%9F",
    );
  });

  it("falls back public favicon in order favicon -> authorLogo -> siteLogo -> /logo.svg", () => {
    expect(
      resolvePublicFavicon({
        favicon: "",
        authorLogo: "/static/img/avatar.webp",
        siteLogo: "/static/img/site.webp",
      }),
    ).toBe("/static/img/avatar.webp");
    expect(
      resolvePublicFavicon({
        favicon: "/favicon.ico",
        authorLogo: "/static/img/avatar.webp",
        siteLogo: "/static/img/site.webp",
      }),
    ).toBe("/static/img/avatar.webp");
    expect(
      resolvePublicFavicon({
        favicon: "",
        authorLogo: "",
        siteLogo: "/static/img/site.webp",
      }),
    ).toBe("/static/img/site.webp");
    expect(resolvePublicFavicon({})).toBe("/logo.svg");
  });
});

describe("nested archive route generateMetadata", () => {
  it('uses the current article page for both directory canonical and sharing URLs', async () => {
    vi.doMock('../api/getAllData', () => ({ getPublicMeta: async () => createPublicMeta() }));
    vi.doMock('../page-modules/category/[category]', () => ({ default: () => null }));
    vi.doMock('../page-modules/tag/[tag]', () => ({ default: () => null }));
    try {
      const category = await import('../app/category/[category]/page');
      const tag = await import('../app/tag/[tag]/page');
      for (const page of ['1', '2', '-2', '10001']) {
        const params = Promise.resolve({ category: 'AI%2C%20ML', tag: 'AI%2C%20ML' });
        const searchParams = Promise.resolve({ page });
        for (const [kind, route] of [['category', category], ['tag', tag]] as const) {
          const result = await route.generateMetadata({ params, searchParams });
          const url = `https://blog.example.com/${kind}/AI%2C%20ML${page === '2' ? '?page=2' : ''}`;
          expect(result.alternates?.canonical).toBe(url);
          expect(result.openGraph?.url).toBe(url);
        }
      }
    } finally {
      vi.doUnmock('../api/getAllData');
      vi.doUnmock('../page-modules/category/[category]');
      vi.doUnmock('../page-modules/tag/[tag]');
    }
  });

  it("generates title, canonical URL, and openGraph url for all four category/tag archive routes", async () => {
    const publicMeta = createPublicMeta();
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn(async () => publicMeta),
    }));
    vi.doMock("../page-modules/category/[category]/archive/[year]", () => ({
      default: () => null,
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({ props: {} })),
    }));
    vi.doMock("../page-modules/category/[category]/archive/[year]/[month]", () => ({
      default: () => null,
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({ props: {} })),
    }));
    vi.doMock("../page-modules/tag/[tag]/archive/[year]", () => ({
      default: () => null,
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({ props: {} })),
    }));
    vi.doMock("../page-modules/tag/[tag]/archive/[year]/[month]", () => ({
      default: () => null,
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({ props: {} })),
    }));

    const catYear = await import("../app/category/[category]/archive/[year]/page");
    const catMonth = await import("../app/category/[category]/archive/[year]/[month]/page");
    const tagYear = await import("../app/tag/[tag]/archive/[year]/page");
    const tagMonth = await import("../app/tag/[tag]/archive/[year]/[month]/page");

    const cyMeta = await catYear.generateMetadata({
      params: Promise.resolve({ category: "%E7%B3%BB%E7%BB%9F", year: "2026" }),
    });
    expect(cyMeta.title).toBe("系统 - 2026年归档 - Acme Notes");
    expect(cyMeta.alternates?.canonical).toBe(
      "https://blog.example.com/category/%E7%B3%BB%E7%BB%9F/archive/2026",
    );
    expect(cyMeta.openGraph?.url).toBe(
      "https://blog.example.com/category/%E7%B3%BB%E7%BB%9F/archive/2026",
    );

    const cmMeta = await catMonth.generateMetadata({
      params: Promise.resolve({ category: "%E7%B3%BB%E7%BB%9F", year: "2026", month: "05" }),
    });
    expect(cmMeta.title).toBe("系统 - 2026年05月归档 - Acme Notes");
    expect(cmMeta.alternates?.canonical).toBe(
      "https://blog.example.com/category/%E7%B3%BB%E7%BB%9F/archive/2026/05",
    );
    expect(cmMeta.openGraph?.url).toBe(
      "https://blog.example.com/category/%E7%B3%BB%E7%BB%9F/archive/2026/05",
    );

    const tyMeta = await tagYear.generateMetadata({
      params: Promise.resolve({ tag: "nextjs", year: "2026" }),
    });
    expect(tyMeta.title).toBe("nextjs - 2026年归档 - Acme Notes");
    expect(tyMeta.alternates?.canonical).toBe(
      "https://blog.example.com/tag/nextjs/archive/2026",
    );
    expect(tyMeta.openGraph?.url).toBe(
      "https://blog.example.com/tag/nextjs/archive/2026",
    );

    const tmMeta = await tagMonth.generateMetadata({
      params: Promise.resolve({ tag: "nextjs", year: "2026", month: "05" }),
    });
    expect(tmMeta.title).toBe("nextjs - 2026年05月归档 - Acme Notes");
    expect(tmMeta.alternates?.canonical).toBe(
      "https://blog.example.com/tag/nextjs/archive/2026/05",
    );
    expect(tmMeta.openGraph?.url).toBe(
      "https://blog.example.com/tag/nextjs/archive/2026/05",
    );

    vi.doUnmock("../api/getAllData");
  });

  it("blocks hidden/non-discoverable SEO leaks while preferring validated coverImage and manual summary when discoverable", () => {
    const publicMeta = createPublicMeta();
    const hiddenArticle = createArticle({
      hidden: true,
      publicDiscoverable: false,
      coverImage: "/static/img/secret-cover.png",
      summary: "Hidden secret summary",
      content: "Hidden content body",
    });

    const hiddenMeta = buildPostMetadata(publicMeta, hiddenArticle);
    expect(hiddenMeta.robots).toEqual({ index: false, follow: false });
    expect(hiddenMeta.description).toBe("Engineering notes on distributed systems");
    expect(hiddenMeta.openGraph?.images).toEqual([{ url: "https://blog.example.com/logo.svg" }]);
    expect(buildArticleJsonLd(publicMeta, hiddenArticle)).toBeNull();

    const discoverableHtmlWork = createArticle({
      contentFormat: "html",
      hidden: false,
      private: false,
      publicDiscoverable: true,
      coverImage: "/static/img/work-cover.webp",
      summary: "  Interactive WebGL simulation with controls.  ",
      content: "<script>const ignore = 1;</script>",
    });
    const htmlMeta = buildPostMetadata(publicMeta, discoverableHtmlWork);
    expect(htmlMeta.robots).toEqual({ index: true, follow: true });
    expect(htmlMeta.description).toBe("Interactive WebGL simulation with controls.");
    expect(htmlMeta.openGraph?.images).toEqual([
      { url: "https://blog.example.com/static/img/work-cover.webp" },
    ]);

    const unsafeCoverWork = createArticle({
      contentFormat: "html",
      publicDiscoverable: true,
      coverImage: "javascript:alert(1)",
      summary: "Safe blurb only",
    });
    const unsafeMeta = buildPostMetadata(publicMeta, unsafeCoverWork);
    expect(unsafeMeta.openGraph?.images).toEqual([
      {
        url: expect.stringMatching(
          /^https:\/\/blog\.example\.com\/og\/post\/ssr-metadata-guide\?v=[0-9a-f]{8}$/,
        ),
      },
    ]);
    expect(unsafeMeta.description).toBe("Safe blurb only");
  });

  it("falls back to dynamic /og/ routes for discoverable image-less posts and series, never for protected content", async () => {
    const publicMeta = createPublicMeta();
    const imageLessPost = createArticle({
      id: 99,
      pathname: "og-default-post",
      content: "Pure text markdown article without inline images.",
      updatedAt: "2026-12-15T01:00:00.000Z",
    });
    const postMeta = buildPostMetadata(publicMeta, imageLessPost);
    expect(postMeta.openGraph?.images).toEqual([
      {
        url: expect.stringMatching(
          /^https:\/\/blog\.example\.com\/og\/post\/og-default-post\?v=[0-9a-f]{8}$/,
        ),
      },
    ]);

    const updatedPostMeta = buildPostMetadata(
      publicMeta,
      createArticle({ ...imageLessPost, title: "Updated Title" }),
    );
    expect((updatedPostMeta.openGraph?.images?.[0] as any)?.url).not.toBe(
      (postMeta.openGraph?.images?.[0] as any)?.url,
    );

    const { getStylePresetById } = await import("@vanblog/style-engine");
    const themedMeta = createPublicMeta();
    (themedMeta.meta.siteInfo as any).styleConfig = getStylePresetById("tokyo-night")!.config;
    const themedPostMeta = buildPostMetadata(themedMeta, imageLessPost);
    expect((themedPostMeta.openGraph?.images?.[0] as any)?.url).not.toBe(
      (postMeta.openGraph?.images?.[0] as any)?.url,
    );

    const postJsonLd = buildArticleJsonLd(publicMeta, imageLessPost);
    expect((postJsonLd?.image as string[])?.[0]).toMatch(
      /^https:\/\/blog\.example\.com\/og\/post\/og-default-post\?v=[0-9a-f]{8}$/,
    );

    vi.resetModules();
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn(async () => publicMeta),
    }));
    vi.doMock("../utils/getPageProps", () => ({
      getSeriesDetailPageProps: vi.fn(async (slug: string) => ({
        series: {
          id: 5,
          slug,
          title: "Distributed Systems",
          description: "Consensus and replication.",
          coverImage: null,
          publishedCount: 4,
          updatedAt: "2026-12-15T02:00:00.000Z",
        },
        items: [],
      })),
    }));
    const seriesPage = await import("../app/series/[slug]/page");
    const seriesMeta = await seriesPage.generateMetadata({
      params: Promise.resolve({ slug: "distributed" }),
      searchParams: Promise.resolve({}),
    });
    expect(seriesMeta.openGraph?.images).toEqual([
      {
        url: expect.stringMatching(
          /^https:\/\/blog\.example\.com\/og\/series\/distributed\?v=[0-9a-f]{8}$/,
        ),
      },
    ]);
    expect(seriesMeta.description).toBe("Consensus and replication.");

    vi.doUnmock("../utils/getPageProps");
    vi.doUnmock("../api/getAllData");
  });

  it("adds publisher to article JSON-LD and emits RSS/Atom alternates only when RSS is enabled on public sites", () => {
    const publicMeta = createPublicMeta();
    const article = createArticle();

    const articleJsonLd = buildArticleJsonLd(publicMeta, article);
    expect(articleJsonLd).toMatchObject({
      "@type": "BlogPosting",
      publisher: {
        "@type": "Organization",
        name: "Acme Notes",
        url: "https://blog.example.com",
        logo: {
          "@type": "ImageObject",
          url: "https://blog.example.com/logo.svg",
        },
      },
    });

    const rssDisabledMeta = buildSiteMetadata(publicMeta, { pathname: "/" });
    expect(rssDisabledMeta.alternates?.types).toBeUndefined();

    const rssEnabledMeta = buildSiteMetadata(
      {
        ...createPublicMeta({ showRSS: "true" }),
        rssEnabled: true,
      },
      { pathname: "/" },
    );
    expect(rssEnabledMeta.alternates?.types).toEqual({
      "application/rss+xml": [
        {
          url: "https://blog.example.com/feed.xml",
          title: "Acme Notes RSS Feed",
        },
      ],
      "application/atom+xml": [
        {
          url: "https://blog.example.com/atom.xml",
          title: "Acme Notes Atom Feed",
        },
      ],
    });

    const privateRssMeta = buildSiteMetadata(
      {
        ...createPublicMeta({ showRSS: "true", privateSite: "true" }),
        rssEnabled: true,
      },
      { pathname: "/" },
    );
    expect(privateRssMeta.alternates?.types).toBeUndefined();
  });

  it("builds BreadcrumbList, CollectionPage, and ProfilePage JSON-LD and suppresses them in privateSite mode", () => {
    const publicMeta = createPublicMeta();

    const breadcrumb = buildBreadcrumbJsonLd(publicMeta, [
      { name: "Home", pathname: "/" },
      { name: "Engineering", pathname: "/category/Engineering" },
    ]);
    expect(breadcrumb).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: "https://blog.example.com/",
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Engineering",
          item: "https://blog.example.com/category/Engineering",
        },
      ],
    });

    const collection = buildCollectionPageJsonLd(publicMeta, {
      name: "Engineering - Category",
      pathname: "/category/Engineering",
      items: [{ name: "SSR Guide", pathname: "/post/ssr-guide" }],
    });
    expect(collection).toMatchObject({
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Engineering - Category",
      url: "https://blog.example.com/category/Engineering",
      isPartOf: {
        "@type": "WebSite",
        name: "Acme Notes",
        url: "https://blog.example.com",
      },
      mainEntity: {
        "@type": "ItemList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "SSR Guide",
            url: "https://blog.example.com/post/ssr-guide",
          },
        ],
      },
    });

    const profile = buildProfilePageJsonLd(publicMeta, {
      pathname: "/about",
      dateModified: "2026-05-01T00:00:00.000Z",
    });
    expect(profile).toMatchObject({
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      url: "https://blog.example.com/about",
      dateModified: "2026-05-01T00:00:00.000Z",
      mainEntity: {
        "@type": "Person",
        name: "Alice",
        description: "Systems writer",
        image: "https://blog.example.com/logo.svg",
        url: "https://blog.example.com",
      },
    });

    const privateMeta = createPublicMeta({ privateSite: "true" });
    expect(buildBreadcrumbJsonLd(privateMeta, [{ name: "Home", pathname: "/" }])).toBeNull();
    expect(
      buildCollectionPageJsonLd(privateMeta, { name: "Works", pathname: "/works" }),
    ).toBeNull();
    expect(buildProfilePageJsonLd(privateMeta)).toBeNull();
  });

  it("renders JSON-LD scripts on non-article routes (series, category, tag, about, works)", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const React = await import("react");
    const layoutProps = {
      siteName: "Acme Notes",
      siteDesc: "Engineering notes",
      baseUrl: "https://blog.example.com",
      logo: "/logo.svg",
      privateSite: "false" as const,
      openArticleLinksInNewWindow: "false" as const,
    };
    const authorCardProps = {
      author: "Alice",
      desc: "Systems writer",
      logo: "/logo.svg",
    };

    vi.resetModules();
    vi.doMock("../page-components/series-detail", () => ({
      default: () => React.createElement("div", null, "series-detail"),
    }));
    vi.doMock("../page-modules/category/[category]", () => ({
      default: () => React.createElement("div", null, "category-detail"),
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({
        props: {
          layoutProps,
          authorCardProps,
          category: "Engineering",
          articles: [{ id: 1, title: "Post A", pathname: "post-a" }],
          page: 1,
          total: 1,
          totalPages: 1,
        },
      })),
    }));
    vi.doMock("../page-modules/tag/[tag]", () => ({
      default: () => React.createElement("div", null, "tag-detail"),
      getStaticPaths: vi.fn(async () => ({ paths: [] })),
      getStaticProps: vi.fn(async () => ({
        props: {
          layoutProps,
          authorCardProps,
          tag: "nextjs",
          articles: [{ id: 2, title: "Post B", pathname: "post-b" }],
          page: 1,
          total: 1,
          totalPages: 1,
        },
      })),
    }));
    vi.doMock("../page-modules/about", () => ({
      default: () => React.createElement("div", null, "about-page"),
      getStaticProps: vi.fn(async () => ({
        props: {
          layoutProps,
          authorCardProps,
          about: { updatedAt: "2026-05-01T00:00:00.000Z", content: "About" },
        },
      })),
    }));
    vi.doMock("../page-components/works", () => ({
      default: () => React.createElement("div", null, "works-page"),
    }));
    vi.doMock("../utils/getPageProps", () => ({
      getSeriesDetailPageProps: vi.fn(async () => ({
        layoutProps,
        authorCardProps,
        series: {
          id: 5,
          slug: "distributed",
          title: "Distributed Systems",
          description: "Consensus notes",
          publishedCount: 1,
        },
        items: [{ id: 3, title: "Raft", pathname: "raft" }],
        total: 1,
        page: 1,
        pageSize: 20,
      })),
      getWorksPageProps: vi.fn(async () => ({
        layoutProps,
        authorCardProps,
        items: [{ id: 4, title: "Shader Lab", pathname: "shader-lab" }],
        total: 1,
        page: 1,
        pageSize: 18,
      })),
    }));

    try {
      const { default: SeriesDetailRoute } = await import("../app/series/[slug]/page");
      const { default: CategoryRoute } = await import("../app/category/[category]/page");
      const { default: TagRoute } = await import("../app/tag/[tag]/page");
      const { default: AboutRoute } = await import("../app/(rich)/about/page");
      const { default: WorksRoute } = await import("../app/works/page");

      const seriesHtml = renderToStaticMarkup(
        await SeriesDetailRoute({
          params: Promise.resolve({ slug: "distributed" }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(seriesHtml).toContain('"@type":"CollectionPage"');
      expect(seriesHtml).toContain('"@type":"BreadcrumbList"');
      expect(seriesHtml).toContain("https://blog.example.com/series/distributed");

      const categoryHtml = renderToStaticMarkup(
        await CategoryRoute({
          params: Promise.resolve({ category: "Engineering" }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(categoryHtml).toContain('"@type":"CollectionPage"');
      expect(categoryHtml).toContain("https://blog.example.com/category/Engineering");

      const tagHtml = renderToStaticMarkup(
        await TagRoute({
          params: Promise.resolve({ tag: "nextjs" }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(tagHtml).toContain('"@type":"CollectionPage"');
      expect(tagHtml).toContain("https://blog.example.com/tag/nextjs");

      const aboutHtml = renderToStaticMarkup(await AboutRoute());
      expect(aboutHtml).toContain('"@type":"ProfilePage"');
      expect(aboutHtml).toContain('"@type":"BreadcrumbList"');
      expect(aboutHtml).toContain("https://blog.example.com/about");

      const worksHtml = renderToStaticMarkup(
        await WorksRoute({ searchParams: Promise.resolve({}) }),
      );
      expect(worksHtml).toContain('"@type":"CollectionPage"');
      expect(worksHtml).toContain("https://blog.example.com/works");
    } finally {
      vi.doUnmock("../page-components/series-detail");
      vi.doUnmock("../page-modules/category/[category]");
      vi.doUnmock("../page-modules/tag/[tag]");
      vi.doUnmock("../page-modules/about");
      vi.doUnmock("../page-components/works");
      vi.doUnmock("../utils/getPageProps");
    }
  });
});
