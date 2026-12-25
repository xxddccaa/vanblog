import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("Series list and detail pages", () => {
  afterEach(() => {
    vi.doUnmock("../components/Layout");
    vi.doUnmock("../components/AuthorCard");
    vi.doUnmock("../components/Link");
    vi.resetModules();
    vi.restoreAllMocks();
  });

  function mockLayoutAndChrome() {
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
  }

  it("renders SeriesListPage titled as 专栏 without 进入阅读 and with centered py-3 footer", async () => {
    mockLayoutAndChrome();
    const { default: SeriesListPage } = await import("../page-components/series");
    const html = renderToStaticMarkup(
      <SeriesListPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{} as any}
        items={[
          {
            id: 10,
            slug: "frontend-visual-craft",
            title: "Visual Craft",
            description: "Design tokens and motion notes",
            coverImage: "/static/img/series-cover.png",
            publishedCount: 5,
            status: "published",
          } as any,
        ]}
      />,
    );

    expect(html).toContain('data-title="专栏"');
    expect(html).toContain('src="/static/img/series-cover.png"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('data-section="series"');
    expect(html).toContain('data-visually-hidden="true"');
    expect(html).toContain(">专栏<");
    expect(html).not.toContain("专栏合集");
    expect(html).not.toContain("进入阅读");
    expect(html).not.toContain("p-4 sm:p-6");
    expect(html).toContain("共 5 篇章节");
    expect(html).toContain("py-3 text-xs leading-none");
  });

  it("renders SeriesDetailPage chapter list without list markers or numeric prefixes", async () => {
    mockLayoutAndChrome();
    const { default: SeriesDetailPage } = await import("../page-components/series-detail");
    const html = renderToStaticMarkup(
      <SeriesDetailPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{} as any}
        series={{
          id: 10,
          slug: "frontend-visual-craft",
          title: "Visual Craft",
          description: "Notes",
          publishedCount: 2,
          status: "published",
        } as any}
        total={2}
        page={1}
        pageSize={20}
        items={[
          {
            id: 101,
            title: "Chapter Alpha",
            pathname: "chapter-alpha",
            position: 1,
            contentFormat: "markdown",
            tags: ["TypeScript", "Design"],
            createdAt: "2026-12-08T00:00:00.000Z",
          } as any,
          {
            id: 102,
            title: "Chapter Beta",
            pathname: "chapter-beta",
            position: 2,
            contentFormat: "html",
            createdAt: "2026-12-09T00:00:00.000Z",
          } as any,
        ]}
      />,
    );

    expect(html).toContain('data-section="series"');
    expect(html).not.toContain('data-visually-hidden="true"');
    expect(html).toContain('list-none');
    expect(html).toContain('list-style:none');
    expect(html).toContain('postMain');
    expect(html).toContain('postDate');
    expect(html).toContain('TypeScript');
    expect(html).toContain('Design');
    expect(html).not.toContain("p-4 sm:p-6");
    expect(html).not.toContain("sm:px-2");
    expect(html).not.toContain(">01<");
    expect(html).not.toContain(">02<");
    expect(html).toContain("Chapter Alpha");
    expect(html).toContain("Chapter Beta");
  });
});
