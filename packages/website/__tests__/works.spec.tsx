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

  it("renders responsive works gallery with zero iframes, cover/gradient fallback, tag pills, and pagination", async () => {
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

    const { default: WorksPage } = await import("../page-components/works");
    const html = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{} as any}
        total={25}
        page={1}
        pageSize={12}
        activeTag="canvas"
        items={[
          {
            id: 1,
            title: "Covered Work",
            pathname: "covered-work",
            path: "covered-work",
            contentFormat: "html",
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
            contentFormat: "html",
            coverImage: null,
            summary: null,
            category: "Demos",
            categories: ["Demos"],
            tags: ["canvas"],
            top: 0,
            createdAt: "2026-12-11T00:00:00.000Z",
            updatedAt: "2026-12-11T00:00:00.000Z",
          },
        ]}
      />,
    );

    expect(html).not.toContain("<iframe");
    expect(html).toContain('src="/static/img/c.png"');
    expect(html).toContain("Custom work description");
    expect(html).toContain(">作品<");
    expect(html).not.toContain("作品实验室");
    expect(html).not.toContain("单页交互 HTML 作品，点击查看体验");
    expect(html).toContain('href="/post/covered-work"');
    expect(html).toContain('href="/post/2"');
    expect(html).toContain('href="/works?tag=svg"');
    expect(html).toContain('href="/works?page=2&amp;tag=canvas"');
  });
});
