// @vitest-environment jsdom
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_PALETTES, getRawContrastRatio } from "@vanblog/style-engine";
import type { PublicSeriesChapterItem, PublicSeriesSummary } from "../api/series";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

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

async function loadListPage() {
  mockLayoutAndChrome();
  return (await import("../page-components/series")).default;
}

async function loadDetailPage() {
  mockLayoutAndChrome();
  return (await import("../page-components/series-detail")).default;
}

const layoutProps = {
  articleWidthMode: "standard",
  menus: [],
  siteName: "VanBlog",
  openArticleLinksInNewWindow: "false",
} as any;

function makeSeries(overrides: Partial<PublicSeriesSummary> = {}): PublicSeriesSummary {
  return {
    id: 1,
    slug: "visual-craft",
    title: "Visual Craft",
    description: "Design tokens and motion notes",
    coverImage: null,
    sortOrder: 0,
    publishedCount: 3,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function makeChapter(overrides: Partial<PublicSeriesChapterItem> = {}): PublicSeriesChapterItem {
  return {
    id: 101,
    title: "Chapter Alpha",
    pathname: "chapter-alpha",
    contentFormat: "markdown",
    tags: [],
    position: 1,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    ...overrides,
  };
}

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

async function mount(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  mountedRoot = root;
  mountedContainer = container;
  return { container, root };
}

function parseHtml(html: string): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

const timezoneRunnerPath = fileURLToPath(
  new URL("./helpers/series-timezone-runner.mjs", import.meta.url),
);

interface SsrTimezoneResult {
  offset: number;
  listHtml: string;
  detailHtml: string;
}

interface HydrationTimezoneResult {
  offset: number;
  list: { errors: string[]; text: string };
  detail: { errors: string[]; text: string };
}

function spawnTimezoneChild<T>(
  mode: "ssr" | "hydrate",
  timezone: string,
  input?: unknown,
): { data: T; stderr: string } {
  const result = spawnSync(process.execPath, [timezoneRunnerPath, mode], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, TZ: timezone },
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    timeout: 15000,
  });
  if (result.error) {
    throw result.error;
  }
  const stderr = (result.stderr || "").trim();
  if (result.status !== 0) {
    throw new Error(
      `Series timezone ${mode} child failed for ${timezone}: ${stderr || result.stdout}`,
    );
  }
  return { data: JSON.parse(result.stdout) as T, stderr };
}

function runTimezoneChild<T>(mode: "ssr" | "hydrate", timezone: string, input?: unknown): T {
  const output = spawnTimezoneChild<T>(mode, timezone, input);
  if (output.stderr) {
    throw new Error(
      `Series timezone ${mode} child wrote to stderr for ${timezone}: ${output.stderr}`,
    );
  }
  return output.data;
}

async function setInputValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clickElement(element: Element | null) {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
}

function cardSlugs(container: ParentNode): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="series-card-"]')).map(
    (node) => node.getAttribute("data-testid")!.replace("series-card-", ""),
  );
}

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot?.unmount();
    });
    mountedRoot = null;
  }
  if (mountedContainer) {
    mountedContainer.remove();
    mountedContainer = null;
  }
  document.body.innerHTML = "";
  vi.doUnmock("../components/Layout");
  vi.doUnmock("../components/AuthorCard");
  vi.doUnmock("../components/Link");
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("Series list and detail pages", () => {
  it("renders the editorial series feed with flat header, covers and typographic rows", async () => {
    const SeriesListPage = await loadListPage();
    const html = renderToStaticMarkup(
      <SeriesListPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        items={[
          makeSeries({
            id: 10,
            slug: "frontend-visual-craft",
            title: "Visual Craft",
            description: "Design tokens and motion notes",
            coverImage: "/static/img/series-cover.png",
            sortOrder: 0,
            publishedCount: 5,
            updatedAt: "2026-12-10T00:00:00.000Z",
          }),
          makeSeries({
            id: 11,
            slug: "systems-notes",
            title: "Systems Notes",
            description: "Runtime reliability field notes",
            coverImage: null,
            sortOrder: 1,
            publishedCount: 0,
            updatedAt: "not-a-date",
          }),
        ]}
      />,
    );
    const container = parseHtml(html);

    expect(container.querySelector('[data-testid="mock-layout"]')?.getAttribute("data-title")).toBe("专栏");
    expect(container.querySelector('[data-section="series"]')).toBeTruthy();
    expect(container.querySelector('[data-section="series"]')?.getAttribute("data-visually-hidden")).toBe("true");
    expect(container.querySelector('[data-section="series"]')?.className).toContain("sr-only");
    expect(container.textContent).not.toContain("共 2 个专栏 · 累计 5 篇公开章节");
    const pageTitle = container.querySelector('#series-page-title');
    expect(pageTitle?.textContent?.trim()).toBe("专栏");
    expect(pageTitle?.className).toContain("sr-only");
    expect(container.querySelector('[data-section="series"]')?.textContent).not.toContain("SERIES");
    expect(html).not.toContain("vb-surface-card");
    expect(html).not.toContain("card-shadow");
    expect(html).not.toContain("md:grid-cols-2");
    expect(html).not.toContain("series-list-grid");
    expect(container.querySelector('[data-testid="series-list"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-toolbar"]')).toBeNull();
    expect(container.querySelector('input[aria-label="搜索专栏"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="series-sort-"]')).toHaveLength(0);

    expect(html).toContain("hover:bg-vb-surface-muted/50");
    expect(html).toContain("w-[2px]");
    expect(html).toContain("focus-visible:ring-2");
    expect(html).toContain("aspect-[3/4]");
    expect(html).toContain("w-[64px]");
    expect(html).toContain("sm:w-[76px]");
    expect(html).toContain("rounded-vb-sm");
    expect(html).toContain("text-[18px]");
    expect(html).toContain("line-clamp-2 text-sm leading-relaxed text-vb-ink-secondary");
    expect(html).not.toContain("group-hover:scale");
    expect(html).not.toContain("group-hover:translate-x");
    expect(html).not.toContain("shadow-sm");
    expect(container.textContent).not.toContain("连载中");
    expect(container.textContent).not.toContain("筹备更新中");
    expect(container.textContent).not.toContain("阅读目录");

    const firstCard = container.querySelector('[data-testid="series-card-frontend-visual-craft"]');
    expect(firstCard?.getAttribute("href")).toBe("/series/frontend-visual-craft");
    expect(firstCard?.className).toContain("grid-cols-[auto_minmax(0,1fr)]");
    expect(firstCard?.className).toContain("sm:grid-cols-[auto_minmax(0,1fr)_auto]");
    const cover = firstCard?.querySelector("img");
    expect(cover?.getAttribute("src")).toBe("/static/img/series-cover.png");
    expect(cover?.getAttribute("alt")).toBe("");
    expect(cover?.getAttribute("loading")).toBe("lazy");
    expect(cover?.getAttribute("decoding")).toBe("async");
    expect(cover?.getAttribute("class")).toContain("object-contain");
    expect(cover?.getAttribute("class")).toContain("border-vb-border");
    expect(cover?.parentElement?.className).toContain("aspect-[3/4]");
    expect(cover?.parentElement?.className).toContain("w-[64px]");
    expect(cover?.parentElement?.className).toContain("sm:w-[76px]");
    expect(firstCard?.innerHTML).toContain("w-[2px]");
    expect(firstCard?.innerHTML).toContain("bg-vb-accent");
    expect(firstCard?.innerHTML).toContain("group-hover:opacity-100");
    expect(firstCard?.textContent).toContain("Visual Craft");
    expect(firstCard?.textContent).toContain("5 篇");
    expect(firstCard?.textContent).toContain("2026.12.10");
    expect(firstCard?.textContent).toContain("→");
    expect(firstCard?.textContent).not.toContain("更新于");

    const secondCard = container.querySelector('[data-testid="series-card-systems-notes"]');
    const fallback = secondCard?.querySelector('[data-testid="series-cover-fallback-systems-notes"]');
    const fallbackText = fallback?.textContent ?? "";
    expect(fallback).toBeTruthy();
    expect(fallback?.getAttribute("data-palette")).toBeNull();
    expect(fallback?.getAttribute("data-motif")).toBeNull();
    expect(fallback?.getAttribute("data-variant")).toBe("list");
    expect(fallback?.getAttribute("class")).toContain("bg-vb-surface");
    expect(fallback?.getAttribute("class")).toContain("border-vb-border");
    expect(fallback?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(fallback?.querySelector('svg[aria-hidden="true"]')?.getAttribute("viewBox")).toBe("0 0 120 160");
    expect(fallback?.querySelector('svg[aria-hidden="true"]')?.getAttribute("class")).toContain("text-vb-accent");
    expect(fallback?.querySelector('svg[aria-hidden="true"]')?.getAttribute("class")).toContain("opacity-[0.07]");
    expect(fallback?.innerHTML).toContain("bg-vb-accent");
    expect(fallbackText).not.toContain("SERIES");
    expect(fallbackText).toContain("SN");
    expect(fallbackText).toContain("0 篇");
    expect(fallbackText).not.toContain("SYSTEMS NOTES");
    expect(secondCard?.querySelector("img")).toBeNull();
    expect(secondCard?.textContent).toContain("0 篇");
    expect(secondCard?.textContent).not.toContain("更新于");
    expect(container.querySelectorAll('svg[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it("shows compact search and sort controls only when there are more than four series", async () => {
    const SeriesListPage = await loadListPage();
    const fourItems = ["alpha", "beta", "gamma", "delta"].map((slug, index) =>
      makeSeries({ id: index + 1, slug, title: `Series ${slug}` }),
    );
    const fourHtml = renderToStaticMarkup(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={fourItems} />,
    );
    const fourContainer = parseHtml(fourHtml);
    expect(fourContainer.querySelector('[data-testid="series-toolbar"]')).toBeNull();
    expect(fourContainer.querySelector('input[aria-label="搜索专栏"]')).toBeNull();
    expect(fourContainer.querySelectorAll('[data-testid^="series-sort-"]')).toHaveLength(0);

    const fiveItems = [...fourItems, makeSeries({ id: 5, slug: "epsilon", title: "Series epsilon" })];
    const fiveContainer = parseHtml(
      renderToStaticMarkup(
        <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={fiveItems} />,
      ),
    );
    expect(fiveContainer.querySelector('[data-testid="series-toolbar"]')).toBeTruthy();
    expect(fiveContainer.querySelector('input[aria-label="搜索专栏"]')).toBeTruthy();
    const sortButtons = Array.from(fiveContainer.querySelectorAll('[data-testid^="series-sort-"]'));
    expect(sortButtons).toHaveLength(3);
    expect(sortButtons.map((button) => button.textContent?.trim())).toEqual([
      "默认排序",
      "最近更新",
      "章节最多",
    ]);
    expect(fiveContainer.querySelector('[data-testid="series-sort-default"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(fiveContainer.querySelector('[data-testid="series-sort-recent"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(fiveContainer.querySelector('[data-testid="series-sort-chapters"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("disables historical filtering and sorting when the toolbar hides after the series count drops", async () => {
    const SeriesListPage = await loadListPage();
    const fiveItems = [
      makeSeries({
        id: 1,
        slug: "alpha",
        title: "Alpha",
        sortOrder: 2,
        updatedAt: "2026-12-01T00:00:00.000Z",
      }),
      makeSeries({
        id: 2,
        slug: "beta",
        title: "Beta",
        sortOrder: 0,
        updatedAt: "2026-12-10T00:00:00.000Z",
      }),
      makeSeries({
        id: 3,
        slug: "gamma",
        title: "Gamma",
        sortOrder: 1,
        updatedAt: "2026-12-05T00:00:00.000Z",
      }),
      makeSeries({
        id: 4,
        slug: "delta",
        title: "Delta",
        sortOrder: 3,
        updatedAt: "2026-12-03T00:00:00.000Z",
      }),
      makeSeries({
        id: 5,
        slug: "epsilon",
        title: "Epsilon",
        sortOrder: 4,
        updatedAt: "2026-12-02T00:00:00.000Z",
      }),
    ];
    const { container, root } = await mount(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={fiveItems} />,
    );
    const input = container.querySelector('input[aria-label="搜索专栏"]') as HTMLInputElement;
    await setInputValue(input, "alpha");
    await clickElement(container.querySelector('[data-testid="series-sort-recent"]'));
    expect(cardSlugs(container)).toEqual(["alpha"]);

    await act(async () => {
      root.render(
        <SeriesListPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          items={fiveItems.slice(0, 4)}
        />,
      );
    });

    expect(container.querySelector('[data-testid="series-toolbar"]')).toBeNull();
    expect(container.querySelector('input[aria-label="搜索专栏"]')).toBeNull();
    expect(container.querySelector('[data-testid="series-empty-state"]')).toBeNull();
    expect(cardSlugs(container)).toEqual(["beta", "gamma", "alpha", "delta"]);
  });

  it("omits the SERIES corner badge and preserves readable monogram contrast across built-in palettes", async () => {
    const SeriesFallbackCover = (await import("../components/SeriesFallbackCover")).default;
    const cover = parseHtml(
      renderToStaticMarkup(
        <SeriesFallbackCover title="Contrast Audit" slug="contrast-audit" articleCount={3} />,
      ),
    ).firstElementChild;
    expect(cover?.textContent).not.toContain("SERIES");
    expect(cover?.querySelector("[data-monogram]")?.textContent).toBe("CA");

    const ratios = BUILT_IN_PALETTES.map((palette) => ({
      id: palette.id,
      ratio: getRawContrastRatio(palette.tokens.ink, palette.tokens.surface),
    }));
    for (const entry of ratios) {
      expect(entry.ratio, entry.id).toBeGreaterThanOrEqual(6);
    }
    expect(Math.min(...ratios.map((entry) => entry.ratio))).toBeGreaterThanOrEqual(6);
  });

  it("keeps monochrome fallback covers deterministic across renders", async () => {
    const SeriesListPage = await loadListPage();
    const items = [
      makeSeries({ id: 1, slug: "one", title: "One", coverImage: null }),
      makeSeries({ id: 2, slug: "two", title: "Two", coverImage: null }),
    ];
    const first = renderToStaticMarkup(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={items} />,
    );
    const second = renderToStaticMarkup(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={items} />,
    );

    expect(first).toBe(second);
    expect(first).not.toContain("SERIES");
    expect(first).not.toContain(">01<");
    expect(first).not.toContain(">02<");
    expect(first).not.toContain("data-palette");
    expect(first).not.toContain("data-motif");
    expect(first).not.toContain("seriesSpine");
    expect(first).not.toContain("seriesBinding");

    const container = parseHtml(first);
    const covers = Array.from(
      container.querySelectorAll('[data-testid^="series-cover-fallback-"]'),
    );
    expect(covers).toHaveLength(2);
    expect(covers.map((cover) => cover.getAttribute("data-palette"))).toEqual([null, null]);
    expect(covers.map((cover) => cover.getAttribute("data-motif"))).toEqual([null, null]);
    expect(covers[0]?.textContent).toContain("ON");
    expect(covers[1]?.textContent).toContain("TW");
    expect(covers[0]?.textContent).not.toContain("SERIES");
    expect(covers[0]?.textContent).toContain("3 篇");
    expect(covers[1]?.textContent).toContain("3 篇");
  });

  it("renders deterministic monochrome covers, monograms and counts across title shapes", async () => {
    const SeriesFallbackCover = (await import("../components/SeriesFallbackCover")).default;
    const seenMonograms = new Set<string>();

    for (let index = 0; index < 48; index += 1) {
      const suffix = `${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(
        97 + Math.floor(index / 26),
      )}`;
      const html = renderToStaticMarkup(
        <SeriesFallbackCover
          title={`Topic ${suffix}`}
          slug={`catalog-${suffix}`}
          articleCount={index}
          variant="list"
        />,
      );
      const cover = parseHtml(html).firstElementChild;
      expect(cover?.getAttribute("data-palette")).toBeNull();
      expect(cover?.getAttribute("data-motif")).toBeNull();
      expect(cover?.getAttribute("class")).toContain("bg-vb-surface");
      expect(cover?.getAttribute("class")).toContain("border-vb-border");
      const svg = cover?.querySelector('svg[aria-hidden="true"]');
      expect(svg).toBeTruthy();
      expect(cover?.querySelectorAll("svg")).toHaveLength(1);
      expect(svg?.getAttribute("viewBox")).toBe("0 0 120 160");
      expect(svg?.getAttribute("class")).toContain("text-vb-accent");
      expect(svg?.getAttribute("class")).toContain("opacity-[0.07]");
      const text = cover?.textContent ?? "";
      expect(text).not.toContain("SERIES");
      expect(text).toContain(`${index} 篇`);
      const monogram = cover?.querySelector("[data-monogram]")?.textContent ?? "";
      expect(monogram.length).toBeGreaterThan(0);
      expect(monogram).not.toMatch(/\p{N}/u);
      seenMonograms.add(monogram);
    }

    expect(seenMonograms.size).toBeGreaterThan(1);

    const listHtml = renderToStaticMarkup(
      <SeriesFallbackCover
        title="Alpha Notes"
        slug="stable-series"
        variant="list"
        articleCount={4}
      />,
    );
    const detailHtml = renderToStaticMarkup(
      <SeriesFallbackCover
        title="Alpha Notes"
        slug="stable-series"
        variant="detail"
        articleCount={4}
      />,
    );
    const repeatedHtml = renderToStaticMarkup(
      <SeriesFallbackCover
        title="Alpha Notes"
        slug="stable-series"
        variant="detail"
        articleCount={4}
      />,
    );
    expect(detailHtml).toBe(repeatedHtml);
    const listCover = parseHtml(listHtml).firstElementChild;
    const detailCover = parseHtml(detailHtml).firstElementChild;
    expect(detailCover?.getAttribute("data-variant")).toBe("detail");
    expect(detailCover?.getAttribute("data-palette")).toBeNull();
    expect(listCover?.getAttribute("data-palette")).toBeNull();
    expect(listCover?.querySelector("[data-monogram]")?.textContent).toBe("AN");
    expect(detailCover?.querySelector("[data-monogram]")?.textContent).toBe("AN");
    for (const cover of [listCover, detailCover]) {
      expect(cover?.textContent).not.toContain("SERIES");
      expect(cover?.textContent).toContain("AN");
      expect(cover?.textContent).toContain("4 篇");
    }
    expect(detailCover?.textContent).not.toContain("Alpha Notes");

    const countCases: Array<[number | undefined, string]> = [
      [0, "0 篇"],
      [-3, "0 篇"],
      [12, "12 篇"],
      [undefined, "专栏合集"],
    ];
    for (const [articleCount, expected] of countCases) {
      const cover = parseHtml(
        renderToStaticMarkup(
          <SeriesFallbackCover title="Count Test" slug="count-test" articleCount={articleCount} />,
        ),
      ).firstElementChild;
      expect(cover?.textContent).toContain(expected);
    }

    const monogramCases = [
      { title: "前端视觉工艺", slug: "frontend-visual", expected: "前端" },
      { title: "2026 系统笔记", slug: "systems-notes", expected: "系统" },
      { title: "𠮷野家", slug: "extended-han", expected: "𠮷野" },
      { title: "Visual Craft", slug: "visual-craft", expected: "VC" },
      { title: "VanBlog", slug: "vanblog", expected: "VB" },
      { title: "01. AI Systems", slug: "punctuation-prefix", expected: "AI" },
      { title: "２０２６ AI Systems", slug: "fullwidth-prefix", expected: "AI" },
      { title: "1\uFE0F\u20E3 AI Systems", slug: "keycap-prefix", expected: "AI" },
      { title: "〇〇 AI Systems", slug: "ideographic-number-prefix", expected: "AI" },
      { title: "e\u0301clair", slug: "nfd-single", expected: "\u00c9C" },
      { title: "e\u0301cole guide", slug: "nfd-multi", expected: "\u00c9G" },
      { title: "ab\u0301App", slug: "nfd-camel-noncomposable", expected: "AA" },
      { title: "ae\u0301App", slug: "nfd-camel-composable", expected: "AA" },
      { title: "E\u0301A Guide", slug: "nfd-acronym", expected: "\u00c9A" },
      { title: "überNotes", slug: "unicode-camel", expected: "ÜN" },
      { title: "书", slug: "single-han", expected: "书" },
      { title: "2026 !!!", slug: "empty-title", expected: "集" },
      { title: "２０２６ !!!", slug: "fullwidth-empty", expected: "集" },
      { title: "1\uFE0F\u20E3", slug: "keycap-only", expected: "集" },
      { title: "〇〇", slug: "ideographic-number-only", expected: "集" },
    ];
    for (const entry of monogramCases) {
      const cover = parseHtml(
        renderToStaticMarkup(
          <SeriesFallbackCover title={entry.title} slug={entry.slug} variant="list" />,
        ),
      ).firstElementChild;
      const monogramNode = cover?.querySelector("[data-monogram]");
      const text = cover?.textContent ?? "";
      expect(monogramNode?.getAttribute("data-monogram")).toBe(entry.expected);
      expect(monogramNode?.textContent).toBe(entry.expected);
      expect(monogramNode?.textContent ?? "").not.toMatch(/\p{N}/u);
      expect(text).toContain(entry.expected);
      expect(text).not.toContain("SERIES");
      expect(text).toContain("专栏合集");
      expect(cover?.getAttribute("data-palette")).toBeNull();
      expect(cover?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it("renders series empty and unavailable states", async () => {
    const SeriesListPage = await loadListPage();
    const emptyHtml = renderToStaticMarkup(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={[]} />,
    );
    const emptyContainer = parseHtml(emptyHtml);
    expect(emptyContainer.querySelector('[data-testid="series-empty-state"]')?.getAttribute("data-empty-reason")).toBe("empty");
    expect(emptyContainer.textContent).toContain("暂无已发布的专栏。");
    expect(emptyContainer.querySelector('[data-testid="series-toolbar"]')).toBeNull();

    const unavailableHtml = renderToStaticMarkup(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={[]} unavailable />,
    );
    const unavailableContainer = parseHtml(unavailableHtml);
    expect(
      unavailableContainer.querySelector('[data-testid="series-empty-state"]')?.getAttribute("data-empty-reason"),
    ).toBe("unavailable");
    expect(unavailableContainer.textContent).toContain("暂时无法加载专栏列表，请稍后重试。");
  });

  it("filters the feed by title and description and clears an empty match", async () => {
    const SeriesListPage = await loadListPage();
    const items = [
      makeSeries({ id: 1, slug: "alpha", title: "Design Systems", description: "Tokens and typography" }),
      makeSeries({ id: 2, slug: "beta", title: "Runtime Notes", description: "Caching and queues" }),
      makeSeries({ id: 3, slug: "gamma", title: "Motion Craft", description: "Editorial interactions" }),
      makeSeries({ id: 4, slug: "delta", title: "Data Pipelines", description: "Streams and windows" }),
      makeSeries({ id: 5, slug: "epsilon", title: "Edge Delivery", description: "Caching at the edge" }),
    ];
    const { container } = await mount(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={items} />,
    );
    expect(container.querySelector('[data-testid="series-toolbar"]')).toBeTruthy();
    const input = container.querySelector('input[aria-label="搜索专栏"]') as HTMLInputElement;
    expect(cardSlugs(container)).toEqual(["alpha", "beta", "gamma", "delta", "epsilon"]);

    await setInputValue(input, "  RUNTIME  ");
    expect(cardSlugs(container)).toEqual(["beta"]);

    await setInputValue(input, "editorial");
    expect(cardSlugs(container)).toEqual(["gamma"]);

    await setInputValue(input, "missing");
    const empty = container.querySelector('[data-testid="series-empty-state"]');
    expect(empty?.getAttribute("data-empty-reason")).toBe("filter");
    expect(empty?.textContent).toContain("没有找到与「missing」匹配的专栏。");
    const clearButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "清空筛选",
    );
    await clickElement(clearButton ?? null);

    expect(input.value).toBe("");
    expect(cardSlugs(container)).toEqual(["alpha", "beta", "gamma", "delta", "epsilon"]);
  });

  it("sorts stably by default order, recent update and chapter count without mutating props", async () => {
    const SeriesListPage = await loadListPage();
    const original = [
      makeSeries({
        id: 1,
        slug: "beta",
        sortOrder: 2,
        updatedAt: "2026-12-01T00:00:00.000Z",
        publishedCount: 4,
      }),
      makeSeries({ id: 2, slug: "alpha", sortOrder: 0, updatedAt: "bad-date", publishedCount: 2 }),
      makeSeries({
        id: 3,
        slug: "gamma",
        sortOrder: 1,
        updatedAt: "2026-12-12T00:00:00.000Z",
        publishedCount: 4,
      }),
      makeSeries({
        id: 4,
        slug: "delta",
        sortOrder: 1,
        updatedAt: "2026-12-05T00:00:00.000Z",
        publishedCount: 9,
      }),
      makeSeries({ id: 5, slug: "epsilon", sortOrder: 3, updatedAt: "", publishedCount: 1 }),
    ];
    const snapshot = original.map((item) => item.slug);
    const { container } = await mount(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={original} />,
    );

    expect(cardSlugs(container)).toEqual(["alpha", "gamma", "delta", "beta", "epsilon"]);

    await clickElement(container.querySelector('[data-testid="series-sort-recent"]'));
    expect(container.querySelector('[data-testid="series-sort-recent"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-testid="series-sort-default"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(cardSlugs(container)).toEqual(["gamma", "delta", "beta", "alpha", "epsilon"]);

    await clickElement(container.querySelector('[data-testid="series-sort-chapters"]'));
    expect(container.querySelector('[data-testid="series-sort-chapters"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(cardSlugs(container)).toEqual(["delta", "beta", "gamma", "alpha", "epsilon"]);
    expect(original.map((item) => item.slug)).toEqual(snapshot);
  });

  it("renders the responsive detail hero, dynamic page CTA, two-line chapter titles and pagination", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const html = renderToStaticMarkup(
      <SeriesDetailPage
        layoutProps={{ ...layoutProps, openArticleLinksInNewWindow: "true" }}
        authorCardProps={{} as any}
        series={makeSeries({
          id: 10,
          slug: "frontend-visual-craft",
          title: "Visual Craft",
          description: "Design tokens and motion notes",
          coverImage: "/static/img/series-cover.png",
          sortOrder: 1,
          publishedCount: 2,
          updatedAt: "2026-12-10T00:00:00.000Z",
        })}
        total={30}
        page={2}
        pageSize={10}
        items={[
          makeChapter({
            id: 101,
            title: "Chapter Alpha",
            pathname: "chapter-alpha",
            position: 11,
            contentFormat: "markdown",
            tags: ["TypeScript", "Design"],
            createdAt: "2026-12-08T00:00:00.000Z",
          }),
          makeChapter({
            id: 102,
            title: "Chapter Beta",
            pathname: "chapter-beta",
            position: 12,
            contentFormat: "html",
            tags: [],
            createdAt: "2026-12-09T00:00:00.000Z",
          }),
        ]}
      />,
    );
    const container = parseHtml(html);

    expect(container.querySelector('[data-testid="mock-layout"]')?.getAttribute("data-title")).toBe("Visual Craft");
    expect(container.querySelector('[data-section="series"]')).toBeTruthy();
    expect(container.querySelector('[data-visually-hidden="true"]')).toBeNull();
    expect(html).not.toContain("md:grid-cols-2");

    const back = Array.from(container.querySelectorAll("a")).find((link) =>
      link.textContent?.includes("返回全部专栏"),
    );
    expect(back?.getAttribute("href")).toBe("/series");

    const hero = container.querySelector('[data-testid="series-detail-hero"]');
    expect(hero).toBeTruthy();
    expect(hero?.className).toContain("flex-row");
    expect(hero?.className).not.toContain("flex-col");
    expect(hero?.className).toContain("rounded-vb-md");
    expect(hero?.className).toContain("border-vb-border");
    expect(hero?.className).not.toContain("shadow");
    const cover = container.querySelector('[data-testid="series-detail-hero"] img');
    expect(cover?.getAttribute("src")).toBe("/static/img/series-cover.png");
    expect(cover?.getAttribute("loading")).toBe("eager");
    expect(cover?.getAttribute("decoding")).toBe("async");
    expect(cover?.getAttribute("class")).toContain("object-contain");
    expect(cover?.getAttribute("class")).toContain("border-vb-border");
    expect(cover?.parentElement?.className).toContain("aspect-[3/4]");
    expect(cover?.parentElement?.className).toContain("w-[84px]");
    expect(cover?.parentElement?.className).toContain("sm:w-[108px]");
    const description = container.querySelector('[data-testid="series-detail-desc"]');
    expect(description?.textContent).toBe("Design tokens and motion notes");
    expect(description?.getAttribute("class")).toContain("[overflow-wrap:anywhere]");
    expect(container.textContent).not.toContain("共 2 篇公开章节");
    expect(container.textContent).not.toContain("更新于 2026-12-10");

    const start = container.querySelector('[data-testid="series-start-reading"]');
    expect(start?.textContent?.trim()).toBe("从第 11 篇开始阅读 →");
    expect(start?.getAttribute("href")).toBe("/post/chapter-alpha");
    expect(start?.getAttribute("target")).toBe("_blank");

    const filterInput = container.querySelector('input[aria-label="筛选本专栏章节"]');
    expect(filterInput).toBeTruthy();
    expect(filterInput?.getAttribute("placeholder")).toBe("筛选本专栏章节");

    const list = container.querySelector('[data-testid="series-chapters-list"]');
    expect(list?.className).toContain("list-none");
    expect(list?.getAttribute("style")).toContain("list-style:none");

    const first = container.querySelector('[data-testid="series-chapter-link-11"]');
    expect(first?.getAttribute("href")).toBe("/post/chapter-alpha");
    expect(first?.getAttribute("target")).toBe("_blank");
    expect(first?.textContent).toContain("11");
    expect(first?.textContent).toContain("Chapter Alpha");
    expect(first?.textContent).toContain("TypeScript");
    expect(first?.textContent).toContain("Design");
    expect(first?.textContent).toContain("2026-12-08");
    const firstTitle = Array.from(first?.querySelectorAll("span") ?? []).find(
      (node) => node.textContent === "Chapter Alpha",
    );
    expect(firstTitle?.className).toContain("line-clamp-2");
    expect(firstTitle?.className).not.toContain("truncate");
    expect(first?.querySelector("time")).toBeTruthy();
    expect(first?.querySelector("time")?.className).toContain("col-start-2");
    expect(first?.querySelector("time")?.className).toContain("sm:col-start-3");
    const firstItem = first?.closest("li");
    const secondItem = container.querySelector('[data-testid="series-chapter-link-12"]')?.closest("li");
    expect(firstItem?.querySelector(".bg-vb-accent")).toBeTruthy();
    expect(firstItem?.querySelector(".w-\\[2px\\]")).toBeTruthy();
    expect(secondItem?.querySelector(".bg-vb-accent")).toBeNull();

    const second = container.querySelector('[data-testid="series-chapter-link-12"]');
    expect(second?.textContent).toContain("12");
    expect(second?.textContent).toContain("Chapter Beta");
    expect(second?.textContent).toContain("HTML 作品");
    expect(second?.textContent).toContain("2026-12-09");
    expect(html).toContain(">11<");
    expect(html).toContain(">12<");

    const prev = Array.from(container.querySelectorAll("a")).find(
      (link) => link.textContent?.trim() === "上一页",
    );
    const next = Array.from(container.querySelectorAll("a")).find(
      (link) => link.textContent?.trim() === "下一页",
    );
    expect(prev?.getAttribute("href")).toBe("/series/frontend-visual-craft?page=1");
    expect(next?.getAttribute("href")).toBe("/series/frontend-visual-craft?page=3");
    expect(container.textContent).toContain("第 2 / 3 页");
  });

  it("renders a deterministic fallback cover and hides reading/filter controls when there are no chapters", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const html = renderToStaticMarkup(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={makeSeries({
          slug: "fallback-series",
          title: "Fallback Series",
          description: "No cover yet",
          coverImage: null,
          sortOrder: 0,
          publishedCount: 0,
          updatedAt: "invalid",
        })}
        total={0}
        page={1}
        pageSize={30}
        items={[]}
      />,
    );
    const container = parseHtml(html);
    expect(container.querySelector('[data-testid="series-detail-hero"] img')).toBeNull();
    const fallback = container.querySelector('[data-testid="series-detail-cover-fallback"]');
    const fallbackText = fallback?.textContent ?? "";
    expect(fallback).toBeTruthy();
    expect(fallback?.getAttribute("data-variant")).toBe("detail");
    expect(fallback?.getAttribute("data-palette")).toBeNull();
    expect(fallback?.getAttribute("data-motif")).toBeNull();
    expect(fallback?.getAttribute("class")).toContain("bg-vb-surface");
    expect(fallback?.getAttribute("class")).toContain("border-vb-border");
    expect(fallback?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(fallbackText).toContain("FS");
    expect(fallbackText).toContain("0 篇");
    expect(fallbackText).not.toContain("Fallback Series");
    expect(fallbackText).not.toContain("FALLBACK SERIES");
    expect(fallbackText).not.toContain("专栏合集");
    expect(fallbackText).not.toContain("SERIES");
    expect(fallbackText).not.toContain("01");
    expect(container.querySelector('[data-testid="series-start-reading"]')).toBeNull();
    expect(container.querySelector('input[aria-label="筛选本专栏章节"]')).toBeNull();
    expect(container.textContent).not.toContain("从第 1 篇开始阅读");
    expect(container.textContent).not.toContain("更新于");
    expect(container.querySelector('[data-testid="series-chapters-list"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-empty"]')?.getAttribute("data-empty-reason")).toBe(
      "empty",
    );

    const singleHtml = renderToStaticMarkup(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={makeSeries({ publishedCount: 1 })}
        total={1}
        page={1}
        pageSize={30}
        items={[makeChapter({ position: 0 })]}
      />,
    );
    const singleContainer = parseHtml(singleHtml);
    const singleFallback = singleContainer.querySelector('[data-testid="series-detail-cover-fallback"]');
    const singleFallbackText = singleFallback?.textContent ?? "";
    expect(singleFallbackText).not.toContain("SERIES");
    expect(singleFallbackText).toContain("VC");
    expect(singleFallbackText).not.toContain("Visual Craft");
    expect(singleFallbackText).toContain("1 篇");
    expect(singleFallbackText).not.toContain("专栏合集");
    expect(singleContainer.querySelector('[data-testid="series-start-reading"]')?.textContent?.trim()).toBe(
      "从第 1 篇开始阅读 →",
    );
    expect(singleContainer.querySelector('input[aria-label="筛选本专栏章节"]')).toBeNull();
    expect(singleContainer.querySelector('[data-testid="series-chapter-link-1"]')?.textContent).toContain("01");
  });

  it("uses a stable monogram without repeating the full H1 title in fallback covers", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const SeriesFallbackCover = (await import("../components/SeriesFallbackCover")).default;
    const longTitle = "KubernetesObservability";
    const html = renderToStaticMarkup(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={makeSeries({
          slug: "kubernetes-observability",
          title: longTitle,
          coverImage: null,
          publishedCount: 2,
        })}
        total={2}
        page={1}
        pageSize={30}
        items={[makeChapter({ id: 201, position: 1 })]}
      />,
    );
    const container = parseHtml(html);
    const fallback = container.querySelector('[data-testid="series-detail-cover-fallback"]');
    expect(fallback).toBeTruthy();
    expect(fallback?.textContent).not.toContain(longTitle);
    expect(fallback?.textContent).not.toContain("KUBERNETES OBSERVABILITY");
    expect(fallback?.textContent).not.toContain("SERIES");
    expect(fallback?.textContent).toContain("KO");
    expect(fallback?.textContent).toContain("2 篇");

    const listCover = parseHtml(
      renderToStaticMarkup(
        <SeriesFallbackCover
          title={longTitle}
          slug="kubernetes-observability"
          articleCount={2}
          variant="list"
        />,
      ),
    ).firstElementChild;
    expect(listCover?.querySelector("[data-monogram]")?.getAttribute("data-monogram")).toBe(
      fallback?.querySelector("[data-monogram]")?.getAttribute("data-monogram"),
    );
    expect(listCover?.textContent).not.toContain("SERIES");
    expect(listCover?.textContent).toContain("KO");
    expect(listCover?.textContent).toContain("2 篇");
  });

  it("wraps long unbroken series descriptions inside the narrow mobile hero column", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const container = parseHtml(
      renderToStaticMarkup(
        <SeriesDetailPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          series={makeSeries({
            slug: "kubernetes-observability",
            title: "Kubernetes Observability",
            description: "KubernetesOpenTelemetryConfiguration",
            coverImage: "/static/img/series-cover.png",
          })}
          total={1}
          page={1}
          pageSize={30}
          items={[makeChapter({ position: 1 })]}
        />,
      ),
    );
    const hero = container.querySelector('[data-testid="series-detail-hero"]');
    const description = container.querySelector('[data-testid="series-detail-desc"]');
    expect(hero?.className).toContain("flex-row");
    expect(description?.textContent).toBe("KubernetesOpenTelemetryConfiguration");
    expect(description?.getAttribute("class")?.split(/\s+/)).toContain("[overflow-wrap:anywhere]");
  });

  it("filters the current chapter page by title and tags and supports clearing", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const items = [
      makeChapter({
        id: 101,
        title: "Chapter Alpha",
        pathname: "chapter-alpha",
        position: 1,
        tags: ["TypeScript", "Design"],
      }),
      makeChapter({
        id: 102,
        title: "Chapter Beta",
        pathname: "chapter-beta",
        position: 2,
        tags: ["Caching"],
      }),
      makeChapter({ id: 103, title: "Chapter Gamma", pathname: "chapter-gamma", position: 3, tags: [] }),
    ];
    const { container } = await mount(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={makeSeries({ publishedCount: 3 })}
        items={items}
        total={3}
        page={1}
        pageSize={30}
      />,
    );
    expect(container.querySelectorAll('[data-testid^="series-chapter-link-"]')).toHaveLength(3);
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')?.getAttribute("target")).toBe("_self");
    expect(container.querySelector('[data-testid="series-start-reading"]')?.getAttribute("target")).toBe("_self");

    const filterInput = container.querySelector('input[aria-label="筛选本专栏章节"]') as HTMLInputElement;
    await setInputValue(filterInput, "  design  ");
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-link-2"]')).toBeNull();
    expect(container.querySelector('[data-testid="series-chapter-link-3"]')).toBeNull();

    await setInputValue(filterInput, "GAMMA");
    expect(container.querySelector('[data-testid="series-chapter-link-3"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')).toBeNull();
    // Filtered-in chapter 3 must not inherit the reading-start accent bar from items[0].
    expect(
      container.querySelector('[data-testid="series-chapter-link-3"]')?.closest("li")?.querySelector(".bg-vb-accent"),
    ).toBeNull();

    await setInputValue(filterInput, "missing");
    expect(container.querySelectorAll('[data-testid^="series-chapter-link-"]')).toHaveLength(0);
    const empty = container.querySelector('[data-testid="series-chapter-empty"]');
    expect(empty?.getAttribute("data-empty-reason")).toBe("filter");
    expect(empty?.textContent).toContain("没有找到与「missing」匹配的章节。");
    const clearButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "清空筛选",
    );
    await clickElement(clearButton ?? null);

    expect(filterInput.value).toBe("");
    expect(container.querySelectorAll('[data-testid^="series-chapter-link-"]')).toHaveLength(3);
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')?.textContent).toContain("Chapter Alpha");
  });

  it(
    "keeps series dates identical across SSR and cross-timezone hydration",
    () => {
      const ssr = runTimezoneChild<SsrTimezoneResult>("ssr", "Asia/Shanghai");
      expect(ssr.offset).toBe(-480);
      const ssrLosAngeles = runTimezoneChild<SsrTimezoneResult>("ssr", "America/Los_Angeles");
      expect(ssrLosAngeles.offset).toBe(480);
      expect(ssrLosAngeles.listHtml).toBe(ssr.listHtml);
      expect(ssrLosAngeles.detailHtml).toBe(ssr.detailHtml);

      const ssrListContainer = parseHtml(ssr.listHtml);
      const ssrDetailContainer = parseHtml(ssr.detailHtml);
      const ssrListText = ssrListContainer.textContent ?? "";
      const ssrDetailText = ssrDetailContainer.textContent ?? "";
      const ssrListCover = ssrListContainer.querySelector(
        '[data-testid="series-cover-fallback-cross-timezone-series"]',
      );
      const ssrDetailCover = ssrDetailContainer.querySelector(
        '[data-testid="series-detail-cover-fallback"]',
      );
      expect(ssrListCover?.getAttribute("data-palette")).toBeNull();
      expect(ssrListCover?.getAttribute("data-motif")).toBeNull();
      expect(ssrListCover?.getAttribute("class")).toContain("bg-vb-surface");
      expect(ssrListCover?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
      expect(ssrListCover?.querySelector('svg[aria-hidden="true"]')?.getAttribute("viewBox")).toBe(
        "0 0 120 160",
      );
      expect(ssrDetailCover?.getAttribute("data-palette")).toBeNull();
      expect(ssrDetailCover?.querySelector("[data-monogram]")?.getAttribute("data-monogram")).toBe(
        ssrListCover?.querySelector("[data-monogram]")?.getAttribute("data-monogram"),
      );
      expect(ssrDetailCover?.textContent).not.toContain("SERIES");
      expect(ssrDetailCover?.textContent).toContain("CT");
      expect(ssrDetailCover?.textContent).not.toContain("Cross Timezone");
      expect(ssrDetailCover?.textContent).toContain("1 篇");
      expect(ssrListText).toContain("2026.12.10");
      expect(ssrListText).not.toContain("更新于");
      expect(ssrListText).not.toContain("2026-12-09");
      expect(ssrDetailText).not.toContain("更新于");
      expect(ssrDetailText).toContain("2026-12-08");
      expect(ssrDetailText).not.toContain("2026-12-09");

      const hydration = runTimezoneChild<HydrationTimezoneResult>(
        "hydrate",
        "America/Los_Angeles",
        { listHtml: ssr.listHtml, detailHtml: ssr.detailHtml },
      );
      expect(hydration.offset).toBe(480);
      expect(hydration.offset).not.toBe(ssr.offset);
      expect(hydration.list.errors).toEqual([]);
      expect(hydration.detail.errors).toEqual([]);
      expect(hydration.list.text).toContain("Cross Timezone");
      expect(hydration.detail.text).toContain("Cross Timezone");
      expect(hydration.detail.text).toContain("1 篇");
      expect(hydration.list.text).toContain("2026.12.10");
      expect(hydration.list.text).not.toContain("更新于");
      expect(hydration.list.text).not.toContain("2026-12-09");
      expect(hydration.detail.text).not.toContain("更新于");
      expect(hydration.detail.text).toContain("2026-12-08");
      expect(hydration.detail.text).not.toContain("2026-12-09");
    },
    30000,
  );

  it(
    "reports hydration warnings when SSR and client cover attributes diverge",
    () => {
      const ssr = runTimezoneChild<SsrTimezoneResult>("ssr", "Asia/Shanghai");
      expect(ssr.listHtml).not.toContain("data-palette");
      expect(ssr.detailHtml).not.toContain("data-palette");
      expect(ssr.detailHtml).not.toContain("data-motif");
      const mutations: Array<{ warning: string; mutate: (html: string) => string }> = [
        {
          warning: "data-variant",
          mutate: (html) =>
            html.replace(/data-variant="[^"]*"/, 'data-variant="hydration-mismatch"'),
        },
        {
          warning: "className",
          mutate: (html) =>
            html.replace(
              /(<div[^>]*class="[^"]*seriesFallbackCover[^"]*)"/,
              '$1 hydration-mismatch"',
            ),
        },
      ];

      for (const mutation of mutations) {
        const output = spawnTimezoneChild<HydrationTimezoneResult>(
          "hydrate",
          "America/Los_Angeles",
          {
            listHtml: ssr.listHtml,
            detailHtml: mutation.mutate(ssr.detailHtml),
          },
        );
        expect(output.stderr).toContain(mutation.warning);
        expect(output.data.list.errors).toEqual([]);
        expect(output.data.detail.errors).toEqual([]);
        expect(output.data.list.text).toContain("Cross Timezone");
        expect(output.data.detail.text).toContain("Cross Timezone");
        expect(output.data.list.text).toContain("2026.12.10");
        expect(output.data.list.text).not.toContain("2026-12-09");
      }
    },
    30000,
  );

  it("resets chapter filtering when navigating to a one-chapter last page", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const series = makeSeries({
      id: 77,
      slug: "long-series",
      title: "Long Series",
      publishedCount: 31,
    });
    const firstPageItems = [
      makeChapter({ id: 1, title: "Chapter Alpha", pathname: "alpha", position: 1 }),
      makeChapter({ id: 2, title: "Chapter Beta", pathname: "beta", position: 2 }),
    ];
    const { container, root } = await mount(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={series}
        items={firstPageItems}
        total={31}
        page={1}
        pageSize={30}
      />,
    );
    const filterInput = container.querySelector('input[aria-label="筛选本专栏章节"]') as HTMLInputElement;
    await setInputValue(filterInput, "alpha");
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-link-2"]')).toBeNull();
    expect(container.querySelector('[data-testid="series-start-reading"]')?.textContent?.trim()).toBe(
      "从第 1 篇开始阅读 →",
    );

    await act(async () => {
      root.render(
        <SeriesDetailPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          series={series}
          items={[
            makeChapter({
              id: 31,
              title: "Chapter Omega",
              pathname: "omega",
              position: 31,
              createdAt: "2026-12-20T00:00:00.000Z",
            }),
          ]}
          total={31}
          page={2}
          pageSize={30}
        />,
      );
    });

    expect(container.querySelector('input[aria-label="筛选本专栏章节"]')).toBeNull();
    expect(container.querySelector('[data-testid="series-chapter-link-31"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-empty"]')).toBeNull();
    expect(container.textContent).toContain("Chapter Omega");
    expect(container.textContent).toContain("第 2 / 2 页");
    expect(container.querySelector('[data-testid="series-start-reading"]')?.textContent?.trim()).toBe(
      "从第 31 篇开始阅读 →",
    );
  });

  it("isolates chapter filtering across page and series changes", async () => {
    const SeriesDetailPage = await loadDetailPage();
    const series = makeSeries({ id: 80, slug: "series-a", title: "Series A", publishedCount: 2 });
    const pageOne = [
      makeChapter({ id: 1, title: "Chapter Alpha", pathname: "alpha", position: 1 }),
      makeChapter({ id: 2, title: "Chapter Beta", pathname: "beta", position: 2 }),
    ];
    const pageTwo = [
      makeChapter({ id: 3, title: "Chapter Gamma", pathname: "gamma", position: 3 }),
      makeChapter({ id: 4, title: "Chapter Delta", pathname: "delta", position: 4 }),
    ];
    const { container, root } = await mount(
      <SeriesDetailPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        series={series}
        items={pageOne}
        total={4}
        page={1}
        pageSize={2}
      />,
    );
    const filterInput = container.querySelector('input[aria-label="筛选本专栏章节"]') as HTMLInputElement;
    await setInputValue(filterInput, "beta");
    expect(container.querySelector('[data-testid="series-chapter-link-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="series-chapter-link-2"]')).toBeTruthy();

    await act(async () => {
      root.render(
        <SeriesDetailPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          series={series}
          items={pageTwo}
          total={4}
          page={2}
          pageSize={2}
        />,
      );
    });
    const nextPageFilter = container.querySelector('input[aria-label="筛选本专栏章节"]') as HTMLInputElement;
    expect(nextPageFilter.value).toBe("");
    expect(container.querySelector('[data-testid="series-chapter-link-3"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-link-4"]')).toBeTruthy();

    await setInputValue(nextPageFilter, "delta");
    expect(container.querySelector('[data-testid="series-chapter-link-3"]')).toBeNull();
    await act(async () => {
      root.render(
        <SeriesDetailPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          series={makeSeries({ id: 81, slug: "series-b", title: "Series B", publishedCount: 4 })}
          items={[
            makeChapter({ id: 5, title: "Other Three", pathname: "other-three", position: 3 }),
            makeChapter({ id: 6, title: "Other Four", pathname: "other-four", position: 4 }),
          ]}
          total={4}
          page={2}
          pageSize={2}
        />,
      );
    });
    const nextSeriesFilter = container.querySelector('input[aria-label="筛选本专栏章节"]') as HTMLInputElement;
    expect(nextSeriesFilter.value).toBe("");
    expect(container.querySelector('[data-testid="series-chapter-link-3"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="series-chapter-link-4"]')).toBeTruthy();
  });
});
