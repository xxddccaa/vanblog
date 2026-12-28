import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicWorks } from "../api/works";

describe("/works API and gallery page", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.doUnmock("../components/Layout");
    vi.doUnmock("../components/AuthorCard");
    vi.doUnmock("../components/Link");
    vi.resetModules();
    vi.restoreAllMocks();
  });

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

  it("renders minimal works gallery cards with whole-card link, omitted redundant labels/tags, and clearable active filter", async () => {
    vi.resetModules();
    vi.doMock("../components/Layout", () => ({
      default: ({ children, title }: { children: React.ReactNode; title: string }) =>
        React.createElement("main", { "data-testid": "mock-layout", "data-title": title }, children),
    }));
    vi.doMock("../components/AuthorCard", () => ({
      default: () => React.createElement("aside", { "data-testid": "mock-author-card" }),
    }));
    vi.doMock("../components/Link", () => ({
      default: ({ href, children, ...rest }: any) =>
        React.createElement("a", { href, ...rest }, children),
    }));

    const sampleItems = [
      {
        id: 1,
        title: "Covered Work",
        pathname: "covered-work",
        path: "covered-work",
        contentFormat: "html" as const,
        coverImage: "/static/img/c.png",
        summary: "Custom work description",
        category: "Demos",
        categories: ["Demos"],
        tags: ["canvas", "svg"],
        top: 2,
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      {
        id: 2,
        title: "Gradient Fallback Work",
        path: "2",
        contentFormat: "html" as const,
        coverImage: null,
        summary: null,
        category: "Demos",
        categories: ["Demos"],
        tags: ["canvas"],
        top: 0,
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ];

    const { default: WorksPage } = await import("../page-components/works");
    const unfilteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{} as any}
        total={2}
        page={1}
        pageSize={12}
        items={sampleItems}
      />,
    );

    expect(unfilteredHtml).not.toContain("<iframe");
    expect(unfilteredHtml).not.toContain("p-4 sm:p-6");
    expect(unfilteredHtml).not.toContain('data-testid="works-filter-bar"');
    expect(unfilteredHtml).not.toContain("HTML 作品");
    expect(unfilteredHtml).not.toContain("Demos");
    expect(unfilteredHtml).not.toContain("进入交互体验");
    expect(unfilteredHtml).not.toContain('href="/works?tag=svg"');
    expect(unfilteredHtml).toContain('src="/static/img/c.png"');
    expect(unfilteredHtml).toContain('loading="lazy"');
    expect(unfilteredHtml).toContain('decoding="async"');
    expect(unfilteredHtml).toContain("Custom work description");
    expect(unfilteredHtml).toContain('data-section="works"');
    expect(unfilteredHtml).not.toContain('data-visually-hidden="true"');
    expect(unfilteredHtml).not.toContain("rounded-xl");
    expect(unfilteredHtml).toContain("rounded-vb-md");
    expect(unfilteredHtml).toContain(">作品<");
    expect(unfilteredHtml).not.toContain("作品实验室");
    expect(unfilteredHtml).not.toContain("单页交互 HTML 作品，点击查看体验");
    expect(unfilteredHtml).toContain('href="/post/covered-work"');
    expect(unfilteredHtml).toContain('href="/post/2"');
    expect(unfilteredHtml).toContain('data-testid="work-cover-fallback-2"');
    expect(unfilteredHtml).toContain("WORKS");
    expect(unfilteredHtml).toContain("Gradient Fallback Work");

    const fallbackCover = unfilteredHtml.match(
      /<div[^>]*data-testid="work-cover-fallback-2"[^>]*>[\s\S]*?<\/div>/,
    )?.[0];
    expect(fallbackCover).toBeDefined();
    expect(fallbackCover).toContain("WORKS");
    expect(fallbackCover).toContain("Gradient Fallback Work");
    expect(fallbackCover).not.toContain("/post/");

    const filteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{} as any}
        total={25}
        page={1}
        pageSize={12}
        activeTag="canvas"
        items={sampleItems}
      />,
    );

    expect(filteredHtml).toContain('data-testid="works-filter-bar"');
    expect(filteredHtml).toContain('href="/works"');
    expect(filteredHtml).toContain('href="/works?page=2&amp;tag=canvas"');
    expect(filteredHtml).not.toContain('href="/works?tag=svg"');
  });
});
