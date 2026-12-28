// @vitest-environment jsdom
import fs from "node:fs";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPublicWorks, type PublicWorkItem } from "../api/works";
import {
  WorkCraftArtwork,
  computeWorkSeed,
  resolveWorkCraftArchetype,
} from "../components/WorksGallery/WorkCraftArtwork";
import { resetBodyScrollLocks } from "../utils/bodyScrollLock";
import {
  acquireKeyboardLayer,
  isTopKeyboardLayer,
  KEYBOARD_LAYER_SEARCH,
  KEYBOARD_LAYER_WORK_PLAYGROUND,
  resetKeyboardLayers,
} from "../utils/keyboardLayers";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/dynamic", () => ({
  default: () => {
    const MockHtmlArticleViewer = (props: {
      html?: string;
      title?: string;
      initialHeight?: number;
    }) => {
      const [fullscreen, setFullscreen] = React.useState(false);
      return React.createElement(
        "div",
        {
          className: "vb-html-article-viewer",
          "data-mock-html-viewer": "true",
          "data-initial-height": props.initialHeight,
          "data-html": props.html,
        },
        React.createElement(
          "div",
          {
            className: `vb-html-preview-card${fullscreen ? " vb-html-preview-card--fullscreen" : ""}`,
          },
          React.createElement(
            "div",
            { className: "vb-html-preview-toolbar" },
            React.createElement(
              "button",
              { type: "button", "data-vb-action": "reset" },
              "重置",
            ),
            React.createElement(
              "button",
              {
                type: "button",
                "data-vb-action": "fullscreen",
                onClick: () => setFullscreen((value) => !value),
              },
              fullscreen ? "退出全屏" : "全屏",
            ),
          ),
          React.createElement(
            "div",
            { className: "vb-html-preview-stage" },
            React.createElement("iframe", {
              "data-testid": "mock-sandbox-iframe",
              title: props.title || "sandbox",
            }),
          ),
        ),
      );
    };
    return MockHtmlArticleViewer;
  },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: any) =>
    React.createElement("a", { href, ...rest }, children),
}));

let WorkPlaygroundModal: typeof import("../components/WorksGallery/WorkPlaygroundModal").WorkPlaygroundModal;
let WORK_PREVIEW_CACHE_LIMIT: typeof import("../components/WorksGallery/WorkPlaygroundModal").WORK_PREVIEW_CACHE_LIMIT;
let clearWorkPreviewCache: typeof import("../components/WorksGallery/WorkPlaygroundModal").clearWorkPreviewCache;
let WORK_PLAYGROUND_FOCUSABLE_SELECTOR: typeof import("../components/WorksGallery/WorkPlaygroundModal").WORK_PLAYGROUND_FOCUSABLE_SELECTOR;

beforeAll(async () => {
  const modalModule = await import("../components/WorksGallery/WorkPlaygroundModal");
  WorkPlaygroundModal = modalModule.WorkPlaygroundModal;
  WORK_PREVIEW_CACHE_LIMIT = modalModule.WORK_PREVIEW_CACHE_LIMIT;
  clearWorkPreviewCache = modalModule.clearWorkPreviewCache;
  WORK_PLAYGROUND_FOCUSABLE_SELECTOR = modalModule.WORK_PLAYGROUND_FOCUSABLE_SELECTOR;
});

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

async function waitForAssertion(fn: () => void, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      fn();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }
  throw lastError;
}

describe("/works API and gallery page", () => {
  const originalFetch = globalThis.fetch;
  let capturedLayoutProps: any = null;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
    document.body.style.overflow = "";
    document.body.style.paddingRight = "";
    resetBodyScrollLocks();
    resetKeyboardLayers();
    clearWorkPreviewCache();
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
    const workOne = makeWork({ id: 1, tags: ["canvas", "svg"], categories: ["Demos"], category: "Demos" });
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

  it("renders the open ultraWide exhibition with Bento hero, facets, stretched links, and safe artwork", async () => {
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
          props.children,
        );
      },
    }));
    vi.doMock("../components/AuthorCard", () => ({
      default: () => React.createElement("aside", { "data-testid": "mock-author-card" }),
    }));
    vi.doMock("../components/Link", () => ({
      default: ({ href, children, ...rest }: any) =>
        React.createElement("a", { href, ...rest }, children),
    }));

    const sampleItems = [
      makeWork({ id: 1 }),
      makeWork({
        id: 2,
        title: "Gradient Fallback Work",
        pathname: "2",
        path: "2",
        coverImage: null,
        summary: null,
        tags: ["canvas"],
        createdAt: "2026-12-11T00:00:00.000Z",
      }),
    ];
    const facets = {
      categories: [{ name: "Demos", count: 2 }],
      tags: [
        { name: "canvas", count: 2 },
        { name: "svg", count: 1 },
        { name: "webgl", count: 1 },
      ],
    };
    const { default: WorksPage } = await import("../page-components/works");
    const unfilteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{ author: "Author" } as any}
        total={2}
        page={1}
        pageSize={12}
        items={sampleItems}
        facets={facets}
      />,
    );

    expect(capturedLayoutProps?.contentWidthMode).toBe("ultraWide");
    expect(capturedLayoutProps?.sideBar).toBeNull();
    expect(unfilteredHtml).toContain('data-testid="mock-layout"');
    expect(unfilteredHtml).toContain('data-content-width="ultraWide"');
    expect(unfilteredHtml).toContain('data-sidebar="none"');
    expect(unfilteredHtml).not.toContain("mock-author-card");
    expect(unfilteredHtml).not.toContain("<iframe");
    expect(unfilteredHtml).not.toContain("vb-surface-card");
    expect(unfilteredHtml).not.toContain("WORKS");
    expect(unfilteredHtml).not.toContain("rounded-xl");
    expect(unfilteredHtml).not.toContain("rounded-2xl");
    expect(unfilteredHtml).not.toContain("feGaussianBlur");
    expect(unfilteredHtml).not.toContain('data-visually-hidden="true"');
    expect(unfilteredHtml).toMatch(/<header[^>]*data-section="works"[^>]*><h1[^>]*>作品<\/h1>/);
    expect(unfilteredHtml).toContain("CRAFT / INDEX");
    expect(unfilteredHtml).toContain("交互式单页实验与前端原型，支持原地沙箱试玩。");
    expect(unfilteredHtml).toContain('data-testid="works-filter-toolbar"');
    expect(unfilteredHtml).not.toContain('data-testid="works-filter-bar"');
    expect(unfilteredHtml).toContain('href="/works?category=Demos"');
    expect(unfilteredHtml).toContain('href="/works?tag=canvas"');
    expect(unfilteredHtml).toContain('src="/static/img/c.png"');
    expect(unfilteredHtml).toContain('loading="lazy"');
    expect(unfilteredHtml).toContain('decoding="async"');
    expect(unfilteredHtml).toContain("Custom work description");
    expect(unfilteredHtml).toContain("grid-cols-1 sm:grid-cols-2 lg:grid-cols-3");

    expect((unfilteredHtml.match(/Covered Work/g) || []).length).toBe(1);
    const heroCard = unfilteredHtml.match(
      /<article[^>]*data-testid="work-card-1"[\s\S]*?<\/article>/,
    )?.[0];
    const regularCard = unfilteredHtml.match(
      /<article[^>]*data-testid="work-card-2"[\s\S]*?<\/article>/,
    )?.[0];
    expect(heroCard).toBeDefined();
    expect(regularCard).toBeDefined();
    expect(heroCard).toContain('data-bento-hero="true"');
    expect(heroCard).toContain("md:col-span-2");
    expect(heroCard).toContain("lg:col-span-2");
    expect(regularCard).not.toContain('data-bento-hero="true"');
    expect(heroCard).toContain('data-testid="work-preview-btn-1"');
    expect(heroCard).toContain("▶ 实时试玩");
    const heading = heroCard?.match(/<h2[^>]*>[\s\S]*?<\/h2>/)?.[0] || "";
    expect(heading).toContain("Covered Work");
    expect(heading).not.toContain("<button");
    expect(heading).toContain("vb-stretched-link");
    expect((heroCard?.match(/href="\/works\?tag=/g) || []).length).toBe(3);
    expect(heroCard).not.toContain("?tag=extra");
    expect(heroCard).toContain("2026-12-10");
    expect(heroCard).toContain("↗");

    const fallbackSvg = regularCard?.match(/<svg[^>]*data-work-craft[\s\S]*?<\/svg>/)?.[0];
    expect(fallbackSvg).toBeDefined();
    expect(fallbackSvg).toContain('viewBox="0 0 640 400"');
    expect(fallbackSvg).toContain("var(--vb-color-");
    expect(fallbackSvg).not.toContain("Gradient Fallback Work");
    expect(fallbackSvg).not.toContain("WORKS");
    expect(fallbackSvg).not.toContain("<text");
    expect(fallbackSvg).not.toContain("feGaussianBlur");

    const filteredHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        authorCardProps={{ author: "Author" } as any}
        total={25}
        page={1}
        pageSize={12}
        activeTag="canvas"
        items={sampleItems}
        facets={facets}
      />,
    );
    expect(filteredHtml).toContain('data-testid="works-filter-bar"');
    expect(filteredHtml).toContain('href="/works"');
    expect(filteredHtml).toContain('href="/works?page=2&amp;tag=canvas"');
    expect(filteredHtml).toContain("标签: canvas ×");
    expect(filteredHtml).toContain('href="/works?tag=svg"');
    expect(filteredHtml).not.toContain('data-bento-hero="true"');

    const secondPageHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={25}
        page={2}
        pageSize={12}
        items={sampleItems}
        facets={facets}
      />,
    );
    expect(secondPageHtml).not.toContain('data-bento-hero="true"');

    const singleItemHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={1}
        page={1}
        pageSize={12}
        items={[sampleItems[0]]}
      />,
    );
    expect(singleItemHtml).not.toContain('data-bento-hero="true"');
    expect(singleItemHtml).toContain('data-testid="works-filter-toolbar"');

    const emptyHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={{ articleWidthMode: "standard", menus: [], siteName: "VanBlog" } as any}
        total={0}
        page={1}
        pageSize={18}
        items={[]}
      />,
    );
    expect(emptyHtml).toContain('data-testid="works-empty-state"');
    expect(emptyHtml).toMatch(/<header[^>]*data-section="works"[^>]*><h1[^>]*>作品<\/h1>/);
  });
});

describe("WorkCraftArtwork procedural archetypes", () => {
  it("resolves all seven deterministic archetypes and keeps vector output free of text and blur", () => {
    const cases: Array<[Partial<PublicWorkItem>, string]> = [
      [{ id: 1, title: "Canvas Gravity Lab", summary: "WebGL particle orbit" }, "orbital"],
      [{ id: 2, title: "Metrics Dashboard", summary: "Pulse and chart indicators" }, "telemetry"],
      [{ id: 3, title: "CSS Spring Motion", summary: "Easing curve study" }, "bezier"],
      [{ id: 4, title: "Pomodoro Timer", summary: "Focus clock" }, "chronograph"],
      [{ id: 5, title: "HSL Palette Theme", summary: "Contrast design system" }, "spectrum"],
      [{ id: 6, title: "Sorting Algorithm Graph", summary: "Tree visualization" }, "algorithm"],
      [{ id: 7, title: "Dark-Mode HTML Demo", summary: "Test prototype" }, "blueprint"],
      [{ id: 8, title: "Quiet Observation", summary: "Unmatched description" }, "blueprint"],
    ];

    for (const [overrides, expected] of cases) {
      const work = makeWork({
        ...overrides,
        category: undefined,
        categories: [],
        tags: [],
      });
      expect(resolveWorkCraftArchetype(work)).toBe(expected);
      expect(computeWorkSeed(work)).toBe(computeWorkSeed(work));
      expect(Number.isInteger(computeWorkSeed(work))).toBe(true);

      const first = renderToStaticMarkup(<WorkCraftArtwork work={work} variant="card" />);
      const second = renderToStaticMarkup(<WorkCraftArtwork work={work} variant="card" />);
      expect(first).toBe(second);
      expect(first).toContain('viewBox="0 0 640 400"');
      expect(first).toContain("var(--vb-color-");
      expect(first).toContain('aria-hidden="true"');
      expect(first).toContain(`data-work-craft="${expected}"`);
      expect(first).not.toContain(work.title);
      expect(first).not.toContain(work.summary || "");
      expect(first).not.toContain("WORKS");
      expect(first).not.toContain("feGaussianBlur");
      expect(first).not.toContain("<text");
    }
  });

  it("varies geometry deterministically by work seed", () => {
    const firstWork = makeWork({ id: 11, title: "Canvas Orbit Alpha", summary: "physics" });
    const secondWork = makeWork({ id: 12, title: "Canvas Orbit Beta", summary: "physics" });
    expect(computeWorkSeed(firstWork)).not.toBe(computeWorkSeed(secondWork));
    const firstHtml = renderToStaticMarkup(<WorkCraftArtwork work={firstWork} variant="hero" />);
    const secondHtml = renderToStaticMarkup(<WorkCraftArtwork work={secondWork} variant="hero" />);
    expect(firstHtml).not.toBe(secondHtml);
  });
});

describe("works gallery stylesheet contract", () => {
  it("keeps Bento, hover, elevation, contrast, and reduced-motion contracts with token radii only", () => {
    const css = fs.readFileSync(
      new URL("../styles/works-gallery.module.css", import.meta.url),
      "utf8",
    );
    expect(css).toContain("56fr 44fr");
    expect(css).toContain("cubic-bezier(0.16, 1, 0.3, 1)");
    expect(css).toContain("translateY(-2px)");
    expect(css).toContain('html[data-vb-elevation="flat"]');
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("prefers-contrast: more");
    expect(css).toContain("html.dark");
    expect(css).toContain('html[data-theme="dark"]');
    expect(css).not.toContain("rounded-xl");
    expect(css).not.toContain("rounded-2xl");

    const cardTagsRule = css.match(/\.cardTags\s*\{[^}]*\}/)?.[0] || "";
    const tagLinkRule = css.match(/\.tagLink\s*\{[^}]*\}/)?.[0] || "";
    const modalDialogRule = css.match(/\.modalDialog\s*\{[^}]*\}/)?.[0] || "";
    const modalHeaderRule = css.match(/\.modalHeader\s*\{[^}]*\}/)?.[0] || "";
    const modalStageRule = css.match(/\.modalStage\s*\{[^}]*\}/)?.[0] || "";
    const modalFooterRule = css.match(/\.modalFooter\s*\{[^}]*\}/)?.[0] || "";
    const narrowMediaBlock =
      css.match(/@media \(max-width: 767px\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
    const narrowModalStageRule = narrowMediaBlock.match(/\.modalStage\s*\{[^}]*\}/)?.[0] || "";
    expect(cardTagsRule).not.toMatch(/z-index:/);
    expect(tagLinkRule).toMatch(/position:\s*relative;/);
    expect(tagLinkRule).toMatch(/z-index:\s*2;/);
    expect(modalDialogRule).not.toMatch(/animation:[^;]*\bboth\b/);
    expect(modalHeaderRule).toMatch(/flex-shrink:\s*0;/);
    expect(modalStageRule).toMatch(/min-height:\s*0;/);
    expect(modalStageRule).toMatch(/overflow:\s*auto;/);
    expect(modalFooterRule).toMatch(/flex-shrink:\s*0;/);
    expect(narrowMediaBlock).not.toBe("");
    expect(narrowModalStageRule).not.toMatch(/min-height:\s*(?!0(?:px)?\s*;)\S/);

    const radiusDeclarations = css.match(/border-radius:\s*[^;]+;/g) || [];
    expect(radiusDeclarations.length).toBeGreaterThan(5);
    for (const declaration of radiusDeclarations) {
      expect(declaration).toContain("var(--vb-radius-");
    }
  });
});

describe("WorkPlaygroundModal", () => {
  const originalFetch = globalThis.fetch;
  let roots: Array<ReturnType<typeof createRoot>> = [];

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount();
      });
    }
    roots = [];
    globalThis.fetch = originalFetch;
    clearWorkPreviewCache();
    resetBodyScrollLocks();
    resetKeyboardLayers();
    document.body.innerHTML = "";
    document.body.style.overflow = "";
    document.body.style.paddingRight = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const mountModal = (props: React.ComponentProps<typeof WorkPlaygroundModal>) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    return { container, root, props };
  };

  it("renders zero iframes on first paint and exposes the dialog shell", () => {
    const first = makeWork({ id: 1, title: "First Work", path: "first-work", pathname: "first-work" });
    const second = makeWork({ id: 2, title: "Second Work", path: "second-work", pathname: "second-work" });
    const html = renderToStaticMarkup(
      <WorkPlaygroundModal
        work={first}
        items={[first, second]}
        onClose={() => {}}
        onSelectWork={() => {}}
      />,
    );

    expect(html).not.toContain("<iframe");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="work-playground-title"');
    expect(html).toContain("LIVE HTML");
    expect(html).toContain("First Work");
    expect(html).toContain("← 上一件");
    expect(html).toContain("下一件 →");
    expect(html).toContain("1 / 2");
    expect(html).toContain("完整详情页 ↗");
    expect(html).toContain("正在加载交互作品");
    expect(html).toContain('data-testid="work-playground-loading"');
  });

  it("loads on demand, mounts at most one sandbox iframe, caches previews, locks scroll, and restores focus", async () => {
    const first = makeWork({ id: 1, title: "First Work", path: "first-work", pathname: "first-work" });
    const second = makeWork({ id: 2, title: "Second Work", path: "second-work", pathname: "second-work" });
    const trigger = document.createElement("button");
    trigger.textContent = "open";
    document.body.appendChild(trigger);
    trigger.focus();

    type PreviewResponse = {
      ok: boolean;
      status: number;
      json: () => Promise<unknown>;
    };
    let resolvePreview: ((response: PreviewResponse) => void) | null = null;
    const fetchMock = vi.fn(
      (_url: string) =>
        new Promise<PreviewResponse>((resolve) => {
          resolvePreview = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onClose = vi.fn();
    const onSelectWork = vi.fn();
    const { container, root } = mountModal({} as any);

    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={first}
          items={[first, second]}
          onClose={onClose}
          onSelectWork={onSelectWork}
        />,
      );
    });
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(document.body.style.overflow).toBe("hidden");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resolvePreview).not.toBeNull();

    await act(async () => {
      resolvePreview?.({
        ok: true,
        status: 200,
        json: async () => ({
          id: 1,
          title: "First Work",
          path: "first-work",
          content: "<div>first-work</div>",
        }),
      });
    });
    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="mock-sandbox-iframe"]')).toHaveLength(1);
    });
    expect(
      container.querySelector('[data-mock-html-viewer]')?.getAttribute("data-initial-height"),
    ).toBe("580");
    expect(fetchMock).toHaveBeenCalledWith(
      "/works/preview/1",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );

    const closeButton = container.querySelector<HTMLButtonElement>(
      '[data-testid="work-playground-close"]',
    );
    await act(async () => {
      closeButton?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(trigger);

    await act(async () => {
      root.unmount();
    });
    roots = roots.filter((entry) => entry !== root);
    const remountedRoot = createRoot(container);
    roots.push(remountedRoot);
    await act(async () => {
      remountedRoot.render(
        <WorkPlaygroundModal
          work={first}
          items={[first, second]}
          onClose={onClose}
          onSelectWork={onSelectWork}
        />,
      );
    });
    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="mock-sandbox-iframe"]')).toHaveLength(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows an error with retry, supports arrow navigation, layered Escape, and aborts stale requests", async () => {
    const first = makeWork({ id: 1, title: "First Work", path: "first-work", pathname: "first-work" });
    const second = makeWork({ id: 2, title: "Second Work", path: "second-work", pathname: "second-work" });
    let calls = 0;
    let firstSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        firstSignal = init?.signal || undefined;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        });
      }
      if (calls === 2) {
        return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
      }
      const requestedId = Number(String(url).split("/").pop());
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          id: requestedId,
          title: "Loaded",
          path: "second-work",
          content: "<div>loaded</div>",
        }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const onClose = vi.fn();
    const onSelectWork = vi.fn();
    const { container, root } = mountModal({} as any);

    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={first}
          items={[first, second]}
          onClose={onClose}
          onSelectWork={onSelectWork}
        />,
      );
    });
    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={second}
          items={[first, second]}
          onClose={onClose}
          onSelectWork={onSelectWork}
        />,
      );
    });
    expect(firstSignal?.aborted).toBe(true);

    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="work-playground-error"]')).toBeTruthy();
    });
    const retry = container.querySelector<HTMLButtonElement>('[data-testid="work-playground-retry"]');
    await act(async () => {
      retry?.click();
    });
    await waitForAssertion(() => {
      expect(container.querySelectorAll('[data-testid="mock-sandbox-iframe"]')).toHaveLength(1);
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onSelectWork).toHaveBeenCalledWith(first);

    const fullscreenButton = container.querySelector<HTMLButtonElement>(
      '[data-vb-action="fullscreen"]',
    )!;
    await act(async () => {
      fullscreenButton.click();
    });
    await waitForAssertion(() => {
      expect(container.querySelector(".vb-html-preview-card--fullscreen")).toBeTruthy();
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector(".vb-html-preview-card--fullscreen")).toBeNull();
    expect(document.activeElement).toBe(fullscreenButton);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("keeps the client LRU preview cache capped at 12 entries", () => {
    expect(WORK_PREVIEW_CACHE_LIMIT).toBe(12);
    const source = fs.readFileSync(
      new URL("../components/WorksGallery/WorkPlaygroundModal.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain('dynamic(() => import("../HtmlArticleViewer"), {');
    expect(source).toContain("ssr: false");
    expect(source).toContain("initialHeight={580}");
    expect(source).toContain("new AbortController()");
    expect(source).toContain("acquireBodyScrollLock()");
  });

  it("keys previews by work id and updatedAt and evicts entries beyond 12", async () => {
    let version = 0;
    const fetchMock = vi.fn(async (url: string) => {
      version += 1;
      const current = version;
      const requestedId = Number(String(url).split("/").pop());
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: requestedId,
          title: "Loaded",
          path: "shared-work",
          content: `<div>version-${current}</div>`,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const workV1 = makeWork({
      id: 1,
      title: "Shared Work",
      path: "shared-work",
      pathname: "shared-work",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const workV2 = makeWork({
      ...workV1,
      updatedAt: "2026-12-11T00:00:00.000Z",
    });
    const otherWork = makeWork({
      id: 2,
      title: "Reused Path",
      path: "shared-work",
      pathname: "shared-work",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const { container, root } = mountModal({} as any);

    const renderAndWait = async (work: PublicWorkItem, expectedVersion: number) => {
      await act(async () => {
        root.render(
          <WorkPlaygroundModal
            work={work}
            items={[workV1, workV2, otherWork]}
            onClose={() => {}}
            onSelectWork={() => {}}
          />,
        );
      });
      await waitForAssertion(() => {
        expect(
          container
            .querySelector('[data-mock-html-viewer="true"]')
            ?.getAttribute("data-html"),
        ).toBe(`<div>version-${expectedVersion}</div>`);
      });
    };

    await renderAndWait(workV1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/works/preview/1",
      expect.objectContaining({ cache: "no-store" }),
    );

    await renderAndWait(workV2, 2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await renderAndWait(otherWork, 3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/works/preview/2",
      expect.objectContaining({ cache: "no-store" }),
    );

    await renderAndWait(workV1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const extraWorks = Array.from({ length: 12 }, (_, index) =>
      makeWork({
        id: 100 + index,
        title: `Extra ${index}`,
        path: `extra-${index}`,
        pathname: `extra-${index}`,
        updatedAt: "2026-12-12T00:00:00.000Z",
      }),
    );
    for (const [index, extra] of extraWorks.entries()) {
      await renderAndWait(extra, index + 4);
    }
    expect(fetchMock).toHaveBeenCalledTimes(15);

    await renderAndWait(workV1, 16);
    expect(fetchMock).toHaveBeenCalledTimes(16);
  });

  it("requests previews by stable work id when different works reuse the same path", async () => {
    const oldWork = makeWork({
      id: 1,
      title: "Legacy Work",
      path: "reused-path",
      pathname: "reused-path",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const replacementWork = makeWork({
      id: 2,
      title: "Replacement Work",
      path: "reused-path",
      pathname: "reused-path",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const contentById: Record<number, string> = {
      1: "<div>legacy-work</div>",
      2: "<div>replacement-work</div>",
    };
    const fetchMock = vi.fn(async (url: string) => {
      const requestedId = Number(String(url).split("/").pop());
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: requestedId,
          title: requestedId === 1 ? "Legacy Work" : "Replacement Work",
          path: "reused-path",
          content: contentById[requestedId],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container, root } = mountModal({} as any);

    const renderAndExpect = async (work: PublicWorkItem, expected: string) => {
      await act(async () => {
        root.render(
          <WorkPlaygroundModal
            work={work}
            items={[oldWork, replacementWork]}
            onClose={() => {}}
            onSelectWork={() => {}}
          />,
        );
      });
      await waitForAssertion(() => {
        expect(
          container
            .querySelector('[data-mock-html-viewer="true"]')
            ?.getAttribute("data-html"),
        ).toBe(expected);
      });
    };

    await renderAndExpect(oldWork, contentById[1]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/works/preview/1",
      expect.objectContaining({ cache: "no-store" }),
    );

    await renderAndExpect(replacementWork, contentById[2]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/works/preview/2",
      expect.objectContaining({ cache: "no-store" }),
    );

    await renderAndExpect(oldWork, contentById[1]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("navigates relative works by stable id when adjacent items share a path", async () => {
    const first = makeWork({
      id: 1,
      title: "First Shared",
      path: "shared-path",
      pathname: "shared-path",
    });
    const second = makeWork({
      id: 2,
      title: "Second Shared",
      path: "shared-path",
      pathname: "shared-path",
    });
    const third = makeWork({
      id: 3,
      title: "Third Shared",
      path: "shared-path",
      pathname: "shared-path",
    });
    const fetchMock = vi.fn(async (url: string) => {
      const requestedId = Number(String(url).split("/").pop());
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: requestedId,
          title: `Work ${requestedId}`,
          path: "shared-path",
          content: `<div>work-${requestedId}</div>`,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSelectWork = vi.fn();
    const { container, root } = mountModal({} as any);

    const renderWith = async (work: PublicWorkItem, items: PublicWorkItem[]) => {
      await act(async () => {
        root.render(
          <WorkPlaygroundModal
            work={work}
            items={items}
            onClose={() => {}}
            onSelectWork={onSelectWork}
          />,
        );
      });
    };

    await renderWith(second, [first, second, third]);
    expect(
      container.querySelector('[data-testid="work-playground-counter"]')?.textContent?.trim(),
    ).toBe("2 / 3");

    onSelectWork.mockReset();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="work-playground-prev"]')!.click();
    });
    expect(onSelectWork).toHaveBeenCalledTimes(1);
    expect(onSelectWork).toHaveBeenLastCalledWith(first);

    onSelectWork.mockReset();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="work-playground-next"]')!.click();
    });
    expect(onSelectWork).toHaveBeenCalledTimes(1);
    expect(onSelectWork).toHaveBeenLastCalledWith(third);

    onSelectWork.mockReset();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onSelectWork).toHaveBeenCalledTimes(1);
    expect(onSelectWork).toHaveBeenLastCalledWith(third);

    onSelectWork.mockReset();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(onSelectWork).toHaveBeenCalledTimes(1);
    expect(onSelectWork).toHaveBeenLastCalledWith(first);

    await renderWith(second, [first, second]);
    expect(
      container.querySelector('[data-testid="work-playground-counter"]')?.textContent?.trim(),
    ).toBe("2 / 2");
    onSelectWork.mockReset();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="work-playground-prev"]')!.click();
    });
    expect(onSelectWork).toHaveBeenLastCalledWith(first);

    await renderWith(second, [first, second]);
    onSelectWork.mockReset();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onSelectWork).toHaveBeenLastCalledWith(first);
  });

  it("rejects mismatched preview payload ids without mounting or caching them", async () => {
    const work = makeWork({
      id: 1,
      title: "Selected Work",
      path: "reused-path",
      pathname: "reused-path",
    });
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => {
        const requestedId = Number(String(url).split("/").pop());
        return {
          id: 2,
          title: "Other Work",
          path: "reused-path",
          content: `<div>requested-${requestedId}</div>`,
        };
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { container, root } = mountModal({} as any);

    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={work}
          items={[work]}
          onClose={() => {}}
          onSelectWork={() => {}}
        />,
      );
    });
    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="work-playground-error"]')).toBeTruthy();
    });
    expect(container.querySelector('[data-mock-html-viewer="true"]')).toBeNull();
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/works/preview/1",
      expect.objectContaining({ cache: "no-store" }),
    );

    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: 1,
        title: "Selected Work",
        path: "reused-path",
        content: "<div>verified-work</div>",
      }),
    }));
    const retry = container.querySelector<HTMLButtonElement>('[data-testid="work-playground-retry"]');
    await act(async () => {
      retry?.click();
    });
    await waitForAssertion(() => {
      expect(
        container
          .querySelector('[data-mock-html-viewer="true"]')
          ?.getAttribute("data-html"),
      ).toBe("<div>verified-work</div>");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("traps fullscreen focus inside the preview layer and restores focus when exiting", async () => {
    const work = makeWork({
      id: 1,
      title: "First Work",
      path: "first-work",
      pathname: "first-work",
    });
    const trigger = document.createElement("button");
    trigger.textContent = "open";
    document.body.appendChild(trigger);
    trigger.focus();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: 1,
          title: "First Work",
          path: "first-work",
          content: "<div>first</div>",
        }),
      })),
    );
    const onClose = vi.fn();
    const { container, root } = mountModal({} as any);
    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={work}
          items={[work]}
          onClose={onClose}
          onSelectWork={() => {}}
        />,
      );
    });
    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="mock-sandbox-iframe"]')).toBeTruthy();
    });

    const header = container.querySelector<HTMLElement>("header")!;
    const footer = container.querySelector<HTMLElement>(
      '[data-testid="work-playground-close-sandbox"]',
    )!.parentElement!;
    const fullscreenButton = container.querySelector<HTMLButtonElement>(
      '[data-vb-action="fullscreen"]',
    )!;
    const resetButton = container.querySelector<HTMLButtonElement>('[data-vb-action="reset"]')!;
    const iframe = container.querySelector<HTMLIFrameElement>(
      '[data-testid="mock-sandbox-iframe"]',
    )!;
    const headerClose = container.querySelector<HTMLButtonElement>(
      '[data-testid="work-playground-close"]',
    )!;
    const sentinel = container.querySelector<HTMLElement>(
      '[data-testid="work-playground-focus-sentinel"]',
    )!;

    expect(header.hasAttribute("inert")).toBe(false);
    expect(footer.hasAttribute("inert")).toBe(false);
    expect(sentinel.tabIndex).toBe(-1);

    await act(async () => {
      fullscreenButton.click();
    });
    await waitForAssertion(() => {
      expect(container.querySelector(".vb-html-preview-card--fullscreen")).toBeTruthy();
      expect(header.hasAttribute("inert")).toBe(true);
      expect(header.getAttribute("aria-hidden")).toBe("true");
      expect(footer.hasAttribute("inert")).toBe(true);
      expect(footer.getAttribute("aria-hidden")).toBe("true");
      expect(sentinel.tabIndex).toBe(0);
    });

    resetButton.focus();
    const reverseTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(reverseTab);
    });
    expect(document.activeElement).toBe(iframe);
    expect(document.activeElement).not.toBe(headerClose);

    fullscreenButton.focus();
    const forwardTab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(forwardTab);
    });
    expect(forwardTab.defaultPrevented).toBe(false);

    await act(async () => {
      sentinel.focus();
    });
    expect(document.activeElement).toBe(resetButton);

    await act(async () => {
      headerClose.focus();
    });
    expect(document.activeElement).toBe(resetButton);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await waitForAssertion(() => {
      expect(container.querySelector(".vb-html-preview-card--fullscreen")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
      expect(footer.hasAttribute("inert")).toBe(false);
      expect(sentinel.tabIndex).toBe(-1);
    });
    expect(document.activeElement).toBe(fullscreenButton);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("includes the sandbox iframe in the focus loop and returns keyboard users to a close control", async () => {
    const first = makeWork({
      id: 1,
      title: "First Work",
      path: "first-work",
      pathname: "first-work",
    });
    const second = makeWork({
      id: 2,
      title: "Second Work",
      path: "second-work",
      pathname: "second-work",
    });
    const trigger = document.createElement("button");
    trigger.textContent = "open";
    document.body.appendChild(trigger);
    trigger.focus();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: 1,
          title: "First Work",
          path: "first-work",
          content: "<div>first</div>",
        }),
      })),
    );
    const onClose = vi.fn();
    const { container, root } = mountModal({} as any);
    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={first}
          items={[first, second]}
          onClose={onClose}
          onSelectWork={() => {}}
        />,
      );
    });
    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="mock-sandbox-iframe"]')).toBeTruthy();
    });

    expect(WORK_PLAYGROUND_FOCUSABLE_SELECTOR).toContain("iframe");
    const prev = container.querySelector<HTMLButtonElement>(
      '[data-testid="work-playground-prev"]',
    )!;
    const fullscreen = container.querySelector<HTMLButtonElement>(
      '[data-vb-action="fullscreen"]',
    )!;
    const iframe = container.querySelector<HTMLIFrameElement>(
      '[data-testid="mock-sandbox-iframe"]',
    )!;
    const footerClose = container.querySelector<HTMLButtonElement>(
      '[data-testid="work-playground-close-sandbox"]',
    )!;
    expect(iframe.compareDocumentPosition(footerClose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fullscreen.focus();
    const forwardTab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(forwardTab);
    });
    expect(forwardTab.defaultPrevented).toBe(false);

    footerClose.focus();
    const wrapTab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(wrapTab);
    });
    expect(wrapTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(prev);

    prev.focus();
    const backTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(backTab);
    });
    expect(backTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(footerClose);

    await act(async () => {
      footerClose.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("only handles Escape while the playground is the top keyboard layer", async () => {
    const work = makeWork({
      id: 1,
      title: "First Work",
      path: "first-work",
      pathname: "first-work",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: 1,
          title: "First Work",
          path: "first-work",
          content: "<div>first</div>",
        }),
      })),
    );
    const onClose = vi.fn();
    const { container, root } = mountModal({} as any);
    await act(async () => {
      root.render(
        <WorkPlaygroundModal
          work={work}
          items={[work]}
          onClose={onClose}
          onSelectWork={() => {}}
        />,
      );
    });
    await waitForAssertion(() => {
      expect(container.querySelector('[data-testid="mock-sandbox-iframe"]')).toBeTruthy();
    });
    expect(isTopKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND)).toBe(true);

    const lowerLayerEscape = vi.fn();
    window.addEventListener("keydown", lowerLayerEscape);
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(lowerLayerEscape).not.toHaveBeenCalled();

    const releaseSearchLayer = acquireKeyboardLayer(KEYBOARD_LAYER_SEARCH);
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(lowerLayerEscape).toHaveBeenCalledTimes(1);

    releaseSearchLayer();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    window.removeEventListener("keydown", lowerLayerEscape);
  });
});
