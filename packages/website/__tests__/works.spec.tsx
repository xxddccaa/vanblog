// @vitest-environment jsdom
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicWorks, type PublicWorkItem } from "../api/works";

const makeWork = (overrides: Partial<PublicWorkItem> = {}): PublicWorkItem => ({
  id: 1,
  title: "Covered Work",
  pathname: "covered-work",
  path: "covered-work",
  contentFormat: "html",
  coverImage: "/static/img/c.png",
  summary: "Custom work description",
  category: "Demos",
  categories: ["Demos"],
  tags: ["canvas", "svg", "webgl", "extra"],
  top: 2,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
  ...overrides,
});

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("/works API and editorial article stream", () => {
  const originalFetch = globalThis.fetch;
  let capturedLayoutProps: any = null;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
    capturedLayoutProps = null;
    vi.doUnmock("../components/Layout");
    vi.doUnmock("../components/AuthorCard");
    vi.doUnmock("../components/Link");
    vi.doUnmock("../api/works");
    vi.doUnmock("../api/getAllData");
    vi.doUnmock("../utils/getLayoutProps");
    vi.resetModules();
    vi.restoreAllMocks();
  });

  async function loadWorksPageWithMocks() {
    vi.resetModules();
    vi.doMock("../components/Layout", () => ({
      default: (props: any) => {
        capturedLayoutProps = props;
        return React.createElement(
          "main",
          {
            "data-testid": "mock-layout",
            "data-content-width": props.contentWidthMode,
            "data-sidebar": props.sideBar ? "present" : "none",
            "data-title": props.title,
          },
          props.sideBar,
          props.children,
        );
      },
    }));
    vi.doMock("../components/AuthorCard", () => ({
      default: (props: any) =>
        React.createElement("aside", { "data-testid": "mock-author-card" }, props.option?.author),
    }));
    vi.doMock("../components/Link", () => ({
      default: ({ href, children, ...rest }: any) =>
        React.createElement("a", { href, ...rest }, children),
    }));
    const { default: WorksPage } = await import("../page-components/works");
    return WorksPage;
  }

  it("fetches filtered /api/public/works cleanly and degrades gracefully on HTTP failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        statusCode: 200,
        data: {
          items: [
            {
              id: 7,
              title: "Wave Lab",
              path: "wave-lab",
              contentFormat: "html",
              coverImage: "/static/img/wave.png",
              summary: "Real-time ripple sandbox",
              categories: ["Demos"],
              tags: ["canvas"],
              top: 1,
              createdAt: "2026-12-10T00:00:00.000Z",
              updatedAt: "2026-12-10T00:00:00.000Z",
            },
          ],
          total: 1,
          page: 2,
          pageSize: 12,
        },
      }),
    });
    globalThis.fetch = fetchMock as any;

    const okResult = await getPublicWorks({ page: 2, pageSize: 12, tag: "canvas" });
    expect(okResult.total).toBe(1);
    expect(okResult.items[0].path).toBe("wave-lab");
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "api/public/works?page=2&pageSize=12&tag=canvas",
    );

    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as any;
    const errResult = await getPublicWorks();
    expect(errResult.unavailable).toBe(true);
    expect(errResult.items).toEqual([]);
  });

  it("builds stable full facets with zero extra requests for small unfiltered results", async () => {
    vi.resetModules();
    const workOne = makeWork({
      id: 1,
      categories: ["Demos"],
      category: "Demos",
      tags: ["canvas", "svg"],
    });
    const workTwo = makeWork({
      id: 2,
      title: "Second Work",
      path: "second-work",
      pathname: "second-work",
      categories: ["Tools"],
      category: "Tools",
      tags: ["canvas"],
    });
    const getPublicWorksMock = vi
      .fn()
      .mockResolvedValue({ items: [workOne, workTwo], total: 2, page: 1, pageSize: 18 });
    vi.doMock("../api/works", () => ({ getPublicWorks: getPublicWorksMock }));
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn().mockResolvedValue({}),
    }));
    vi.doMock("../utils/getLayoutProps", () => ({
      getLayoutProps: () => ({ siteName: "VanBlog", categories: [], menus: [] }),
      getAuthorCardShellProps: () => ({ author: "Author" }),
    }));

    const { getWorksPageProps } = await import("../utils/getPageProps");
    const props = await getWorksPageProps();

    expect(getPublicWorksMock).toHaveBeenCalledTimes(1);
    expect(getPublicWorksMock).toHaveBeenCalledWith({
      page: 1,
      pageSize: 18,
      tag: undefined,
      category: undefined,
    });
    expect(props.facets).toEqual({
      categories: [
        { name: "Demos", count: 1 },
        { name: "Tools", count: 1 },
      ],
      tags: [
        { name: "canvas", count: 2 },
        { name: "svg", count: 1 },
      ],
    });
  });

  it("fetches all works for stable facets when filtered or paginated and falls back on failure", async () => {
    vi.resetModules();
    const workOne = makeWork({
      id: 1,
      tags: ["canvas", "svg"],
      categories: ["Demos"],
      category: "Demos",
    });
    const workTwo = makeWork({
      id: 2,
      title: "Second Work",
      path: "second-work",
      pathname: "second-work",
      tags: ["canvas"],
      categories: ["Tools"],
      category: "Tools",
    });
    const getPublicWorksMock = vi.fn(async (options: any) => {
      if (options.tag) {
        return { items: [workOne], total: 1, page: 1, pageSize: 18 };
      }
      return { items: [workOne, workTwo], total: 2, page: 1, pageSize: 60 };
    });
    vi.doMock("../api/works", () => ({ getPublicWorks: getPublicWorksMock }));
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn().mockResolvedValue({}),
    }));
    vi.doMock("../utils/getLayoutProps", () => ({
      getLayoutProps: () => ({ siteName: "VanBlog", categories: [], menus: [] }),
      getAuthorCardShellProps: () => ({ author: "Author" }),
    }));

    const { getWorksPageProps } = await import("../utils/getPageProps");
    const filtered = await getWorksPageProps({ tag: "canvas", page: 1, pageSize: 18 });

    expect(getPublicWorksMock).toHaveBeenCalledTimes(2);
    expect(getPublicWorksMock.mock.calls[1][0]).toEqual({ page: 1, pageSize: 60 });
    expect(filtered.facets.categories).toEqual([
      { name: "Demos", count: 1 },
      { name: "Tools", count: 1 },
    ]);
    expect(filtered.facets.tags).toEqual([
      { name: "canvas", count: 2 },
      { name: "svg", count: 1 },
    ]);

    getPublicWorksMock.mockClear();
    getPublicWorksMock.mockImplementation(async (options: any) => {
      if (options.pageSize === 60) {
        return { items: [], total: 0, page: 1, pageSize: 60, unavailable: true };
      }
      return { items: [workOne], total: 1, page: 1, pageSize: 18 };
    });
    const fallback = await getWorksPageProps({ tag: "canvas" });
    expect(fallback.facets.tags).toEqual([
      { name: "canvas", count: 1 },
      { name: "svg", count: 1 },
    ]);

    getPublicWorksMock.mockClear();
    getPublicWorksMock.mockImplementation(async (options: any) => {
      if (options.pageSize === 60) {
        return { items: [workOne, workTwo], total: 25, page: 1, pageSize: 60 };
      }
      return { items: [workOne, workTwo], total: 25, page: 1, pageSize: 12 };
    });
    const paginated = await getWorksPageProps({ page: 1, pageSize: 12 });
    expect(getPublicWorksMock).toHaveBeenCalledTimes(2);
    expect(getPublicWorksMock.mock.calls[1][0]).toEqual({ page: 1, pageSize: 60 });
    expect(paginated.facets.categories).toHaveLength(2);
  });

  it("paginates /api/public/works up to 10 pages (600 items) when collecting facets", async () => {
    vi.resetModules();
    const getPublicWorksMock = vi.fn(async (options: any) => {
      if (options.pageSize === 60) {
        const idx = options.page;
        return {
          items: [
            makeWork({
              id: idx * 100,
              path: `work-${idx}`,
              pathname: `work-${idx}`,
              categories: [`Cat-${idx}`],
              category: `Cat-${idx}`,
              tags: [`tag-p${idx}`],
            }),
          ],
          total: 720,
          page: idx,
          pageSize: 60,
        };
      }
      return {
        items: [makeWork({ id: 1, path: "work-1", pathname: "work-1", tags: ["tag-p1"] })],
        total: 720,
        page: 1,
        pageSize: 18,
      };
    });
    vi.doMock("../api/works", () => ({ getPublicWorks: getPublicWorksMock }));
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn().mockResolvedValue({}),
    }));
    vi.doMock("../utils/getLayoutProps", () => ({
      getLayoutProps: () => ({ siteName: "VanBlog", categories: [], menus: [] }),
      getAuthorCardShellProps: () => ({ author: "Author" }),
    }));

    const { getWorksPageProps } = await import("../utils/getPageProps");
    const props = await getWorksPageProps({ page: 1, pageSize: 18 });

    const facetCalls = getPublicWorksMock.mock.calls.filter(([opts]) => opts.pageSize === 60);
    expect(facetCalls).toHaveLength(10);
    expect(facetCalls.map(([opts]) => opts.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(props.facets?.tags.map((item) => item.name)).toContain("tag-p10");
    expect(props.facets?.categories.map((item) => item.name)).toContain("Cat-10");
    expect(props.facets?.tags.map((item) => item.name)).not.toContain("tag-p11");
  });

  it("fetches facet pages in bounded batches of 3 and warns on truncation or failed pages", async () => {
    vi.resetModules();
    let inFlight = 0;
    let maxInFlight = 0;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const getPublicWorksMock = vi.fn(async (options: any) => {
      if (options.pageSize === 60) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        if (options.page === 4) {
          return { items: [], total: 720, page: 4, pageSize: 60, unavailable: true };
        }
        return {
          items: [
            makeWork({
              id: options.page * 100,
              path: `work-${options.page}`,
              pathname: `work-${options.page}`,
              tags: [`tag-p${options.page}`],
            }),
          ],
          total: 720,
          page: options.page,
          pageSize: 60,
        };
      }
      return {
        items: [makeWork({ id: 1, path: "work-1", pathname: "work-1", tags: ["tag-p1"] })],
        total: 720,
        page: 1,
        pageSize: 18,
      };
    });
    vi.doMock("../api/works", () => ({ getPublicWorks: getPublicWorksMock }));
    vi.doMock("../api/getAllData", () => ({
      getPublicMeta: vi.fn().mockResolvedValue({}),
    }));
    vi.doMock("../utils/getLayoutProps", () => ({
      getLayoutProps: () => ({ siteName: "VanBlog", categories: [], menus: [] }),
      getAuthorCardShellProps: () => ({ author: "Author" }),
    }));

    try {
      const { getWorksPageProps } = await import("../utils/getPageProps");
      const props = await getWorksPageProps({ page: 1, pageSize: 18 });

      expect(maxInFlight).toBeLessThanOrEqual(3);
      expect(props.facets?.tags.map((item) => item.name)).not.toContain("tag-p4");
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("truncated"));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("page 4"));
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("renders the unified editorial layout with AuthorCard, clean heading, and single-column article stream", async () => {
    const WorksPage = await loadWorksPageWithMocks();
    const sampleItems = [
      makeWork({ id: 1, top: 2 }),
      makeWork({
        id: 2,
        title: "Plain Text Work",
        pathname: "plain-text-work",
        path: "plain-text-work",
        coverImage: null,
        summary: "   ",
        top: 0,
        categories: ["Tools"],
        category: "Tools",
        tags: ["canvas"],
        createdAt: "2026-12-11T00:00:00.000Z",
      }),
      makeWork({
        id: 3,
        title: "Whitespace Cover Work",
        pathname: "whitespace-cover",
        path: "whitespace-cover",
        coverImage: "   ",
        summary: null,
        top: 0,
        categories: ["Tools"],
        category: "Tools",
        tags: [],
        createdAt: "2026-12-12T00:00:00.000Z",
      }),
    ];
    const facets = {
      categories: [
        { name: "Tools", count: 2 },
        { name: "Demos", count: 1 },
      ],
      tags: [
        { name: "canvas", count: 2 },
        { name: "svg", count: 1 },
        { name: "webgl", count: 1 },
      ],
    };

    const html = renderToStaticMarkup(
      <WorksPage
        layoutProps={
          {
            articleWidthMode: "standard",
            openArticleLinksInNewWindow: "true",
            menus: [],
            siteName: "VanBlog",
          } as any
        }
        authorCardProps={{ author: "Author" } as any}
        total={3}
        page={1}
        pageSize={12}
        items={sampleItems}
        facets={facets}
      />,
    );
    const doc = parseHtml(html);

    expect(capturedLayoutProps?.contentWidthMode).toBe("standard");
    expect(capturedLayoutProps?.sideBar).not.toBeNull();
    expect(html).toContain('data-content-width="standard"');
    expect(html).toContain('data-sidebar="present"');
    expect(html).toContain('data-testid="mock-author-card"');
    expect(html).toContain("vb-surface-card card-shadow");

    expect(html).toContain('data-section="works"');
    expect(html).toContain('data-visually-hidden="true"');
    expect(html).toMatch(/<header[^>]*data-section="works"[^>]*><h1[^>]*>作品<\/h1><\/header>/);
    expect(html).not.toContain("共 3 篇");
    expect(html).not.toContain("CRAFT / INDEX");
    expect(html).not.toContain("LIVE HTML");
    expect(html).not.toContain("实时试玩");

    expect(doc.querySelector('[data-testid="works-article-list"]')).not.toBeNull();
    expect(html).not.toContain("works-gallery-grid");
    expect(html).not.toContain("data-bento-hero");
    expect(html).not.toContain("<iframe");

    const coveredArticle = doc.querySelector('[data-testid="work-item-1"]')!;
    const plainArticle = doc.querySelector('[data-testid="work-item-2"]')!;
    const whitespaceCoverArticle = doc.querySelector('[data-testid="work-item-3"]')!;

    expect(coveredArticle.textContent).toContain("置顶");
    expect(coveredArticle.querySelector('[data-vb-pin-badge="true"]')).not.toBeNull();
    expect(plainArticle.textContent).not.toContain("置顶");
    expect(plainArticle.querySelector('[data-vb-pin-badge="true"]')).toBeNull();

    const coveredImg = coveredArticle.querySelector("img");
    expect(coveredImg?.getAttribute("src")).toBe("/static/img/c.png");
    expect(coveredImg?.getAttribute("loading")).toBe("lazy");
    expect(coveredImg?.getAttribute("decoding")).toBe("async");

    expect(plainArticle.querySelector("img")).toBeNull();
    expect(plainArticle.querySelector("svg")).toBeNull();
    expect(plainArticle.querySelector("p")).toBeNull();
    expect(whitespaceCoverArticle.querySelector("img")).toBeNull();
    expect(whitespaceCoverArticle.querySelector("svg")).toBeNull();

    const mainLink = coveredArticle.querySelector("h2 a.vb-stretched-link");
    expect(mainLink?.getAttribute("href")).toBe("/post/covered-work");
    expect(mainLink?.getAttribute("target")).toBe("_blank");
    expect(coveredArticle.querySelectorAll("a a")).toHaveLength(0);
    expect(coveredArticle.querySelectorAll('a[href^="/works?tag="]')).toHaveLength(3);
    expect(coveredArticle.innerHTML).not.toContain("?tag=extra");
    expect(coveredArticle.querySelector('a[href="/works?category=Demos"]')?.parentElement).not.toBe(
      mainLink,
    );
    expect(coveredArticle.textContent).toContain("2026-12-10");
    expect(coveredArticle.querySelector("p")?.textContent).toBe("Custom work description");

    const withoutSidebarHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "wide", menus: [], siteName: "VanBlog" } as any}
        total={1}
        page={1}
        pageSize={12}
        items={[makeWork({ id: 9, tags: [], categories: ["Demos"], category: "Demos" })]}
      />,
    );
    expect(capturedLayoutProps?.contentWidthMode).toBe("wide");
    expect(capturedLayoutProps?.sideBar).toBeNull();
    expect(withoutSidebarHtml).toContain('data-sidebar="none"');
    expect(withoutSidebarHtml).not.toContain('data-testid="works-filter-toolbar"');
    expect(withoutSidebarHtml).toContain('target="_self"');
  });

  it("handles filter toolbar, active bar, top-8 tag overflow, empty/error states, and pagination", async () => {
    const WorksPage = await loadWorksPageWithMocks();
    const tenTags = Array.from({ length: 10 }, (_, idx) => ({
      name: `tag-${idx + 1}`,
      count: 20 - idx,
    }));
    const facets = {
      categories: [
        { name: "Demos", count: 15 },
        { name: "Tools", count: 10 },
      ],
      tags: tenTags,
    };

    const filteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={25}
        page={1}
        pageSize={12}
        activeCategory="Demos"
        activeTag="tag-10"
        items={[makeWork({ id: 1 })]}
        facets={facets}
      />,
    );
    const filteredDoc = parseHtml(filteredHtml);
    expect(filteredHtml).not.toContain("共 25 篇");
    expect(filteredDoc.querySelector('[data-testid="works-filter-toolbar"]')).not.toBeNull();
    expect(filteredDoc.querySelector('[data-testid="works-filter-bar"]')).not.toBeNull();

    expect(filteredDoc.querySelector('[aria-label="按标签筛选"]')).toBeNull();
    expect(filteredDoc.querySelector('[aria-label="按分类筛选"]')).toBeNull();

    expect(filteredHtml).toContain("分类: Demos ×");
    expect(filteredHtml).toContain("标签: tag-10 ×");
    expect(filteredHtml).toContain('href="/works"');
    expect(
      filteredDoc.querySelector('[aria-label="作品分页导航"] a')?.getAttribute("href"),
    ).toBe("/works?page=2&tag=tag-10&category=Demos");

    const pageTwoHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={25}
        page={2}
        pageSize={12}
        items={[makeWork({ id: 2 })]}
        facets={facets}
      />,
    );
    const pageTwoDoc = parseHtml(pageTwoHtml);
    const pageNavLinks = Array.from(pageTwoDoc.querySelectorAll('[aria-label="作品分页导航"] a'));
    expect(pageNavLinks.map((node) => node.textContent)).toEqual(["上一页", "下一页"]);
    expect(pageNavLinks[0].getAttribute("href")).toBe("/works");
    expect(pageNavLinks[1].getAttribute("href")).toBe("/works?page=3");
    expect(pageTwoHtml).toContain("第 2 / 3 页");

    const emptyUnfilteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={0}
        page={1}
        pageSize={18}
        items={[]}
      />,
    );
    const emptyUnfilteredDoc = parseHtml(emptyUnfilteredHtml);
    expect(emptyUnfilteredDoc.querySelector('[data-testid="works-empty-state"]')?.textContent).toContain(
      "暂无公开作品。",
    );
    expect(
      emptyUnfilteredDoc.querySelector('[data-testid="works-empty-state"] a')?.getAttribute("href"),
    ).toBe("/");

    const emptyFilteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={0}
        page={1}
        pageSize={18}
        activeTag="missing"
        items={[]}
      />,
    );
    const emptyFilteredDoc = parseHtml(emptyFilteredHtml);
    expect(emptyFilteredDoc.querySelector('[data-testid="works-empty-state"]')?.textContent).toContain(
      "当前筛选条件下暂无作品。",
    );
    expect(
      emptyFilteredDoc.querySelector('[data-testid="works-empty-state"] a')?.getAttribute("href"),
    ).toBe("/works");
    expect(emptyFilteredDoc.querySelector('[aria-label="按标签筛选"]')).toBeNull();

    const unavailableHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={0}
        page={1}
        pageSize={18}
        unavailable={true}
        items={[]}
      />,
    );
    const unavailableDoc = parseHtml(unavailableHtml);
    expect(unavailableDoc.querySelector('[data-testid="works-empty-state"]')?.textContent).toContain(
      "暂时无法加载作品列表，请稍后重试。",
    );
    expect(unavailableDoc.querySelector('[data-testid="works-empty-state"] a')).toBeNull();
  });

  it("renders long unbroken category and tag names with separate label and count spans", async () => {
    const WorksPage = await loadWorksPageWithMocks();
    const longCategory = "SuperLongCategoryNameWithoutAnySpaces".repeat(3);
    const longTag = "SuperLongTagNameWithoutAnySpaces".repeat(3);
    const html = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={2}
        page={1}
        pageSize={12}
        activeCategory={longCategory}
        activeTag={longTag}
        items={[
          makeWork({
            id: 10,
            categories: ["A"],
            category: "A",
            tags: ["x"],
          }),
        ]}
        facets={{
          categories: [
            { name: longCategory, count: 2 },
            { name: "A", count: 1 },
          ],
          tags: [
            { name: longTag, count: 2 },
            { name: "x", count: 1 },
          ],
        }}
      />,
    );
    const doc = parseHtml(html);

    expect(doc.querySelector('[aria-label="按分类筛选"]')).toBeNull();
    expect(doc.querySelector('[aria-label="按标签筛选"]')).toBeNull();

    const activeBarChips = doc.querySelectorAll('[data-testid="works-filter-bar"] a');
    expect(activeBarChips[0].textContent).toBe(`分类: ${longCategory} ×`);
    expect(activeBarChips[1].textContent).toBe(`标签: ${longTag} ×`);
  });

  it("encodes work detail links consistently via getArticlePath", async () => {
    const WorksPage = await loadWorksPageWithMocks();
    const html = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={1}
        page={1}
        pageSize={18}
        items={[makeWork({ id: 55, path: "wave lab", pathname: "wave lab" })]}
      />,
    );
    const doc = parseHtml(html);
    expect(doc.querySelector("h2 a.vb-stretched-link")?.getAttribute("href")).toBe(
      "/post/wave%20lab",
    );
  });
});

describe("works article-stream stylesheet contract", () => {
  it("uses semantic tokens, respects motion and contrast media queries, and avoids banned rules", () => {
    const css = fs.readFileSync(
      new URL("../styles/works.module.css", import.meta.url),
      "utf8",
    );

    expect(css).not.toMatch(/transition:\s*all\b/);
    expect(css).not.toContain("ease-in");
    expect(css).not.toContain("scale(0)");
    expect(css).not.toContain("rounded-xl");
    expect(css).not.toContain("rounded-2xl");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("prefers-contrast: more");
    expect(css).toContain("pointer: coarse");
    expect(css).toContain("(hover: hover) and (pointer: fine)");
    expect(css).toContain(":focus-visible");
    expect(css).toContain("var(--vb-color-border-strong)");

    const metaLinksRule = css.match(/\.metaLink,\s*\.metaTag\s*\{[^}]*\}/)?.[0] || "";
    expect(metaLinksRule).toMatch(/position:\s*relative;/);
    expect(metaLinksRule).toMatch(/z-index:\s*2;/);
    expect(metaLinksRule).toMatch(/min-width:\s*24px;/);
    expect(metaLinksRule).toMatch(/min-height:\s*24px;/);
    expect(metaLinksRule).toMatch(/max-width:\s*100%;/);
    expect(metaLinksRule).toMatch(/overflow-wrap:\s*anywhere;/);

    const coarseBlock = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
    const coarseMetaRule = coarseBlock.match(/\.metaLink,\s*\.metaTag\s*\{[^}]*\}/)?.[0] || "";
    expect(coarseMetaRule).toMatch(/min-width:\s*44px;/);
    expect(coarseMetaRule).toMatch(/min-height:\s*44px;/);

    const activeFilterChipRule = css.match(/\.activeFilterChip\s*\{[^}]*\}/)?.[0] || "";
    expect(activeFilterChipRule).toMatch(/max-width:\s*100%;/);
    expect(activeFilterChipRule).toMatch(/overflow-wrap:\s*anywhere;/);
    expect(css).not.toContain(".pinBadge");
    expect(css).not.toContain(".tagGroup");
    expect(css).not.toContain(".tagChip");

    const radiusDeclarations = css.match(/border-radius:\s*[^;]+;/g) || [];
    expect(radiusDeclarations.length).toBeGreaterThanOrEqual(3);
    for (const declaration of radiusDeclarations) {
      expect(declaration).toContain("var(--vb-radius-");
    }
  });
});
