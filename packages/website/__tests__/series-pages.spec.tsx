// @vitest-environment jsdom
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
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

interface HydrationCoverSnapshot {
  testId: string | null;
  palette: string | null;
  motif: string | null;
  className: string | null;
}

interface HydrationResultEntry {
  errors: string[];
  consoleErrors: string[];
  text: string;
  cover: HydrationCoverSnapshot | null;
}

interface HydrationTimezoneResult {
  offset: number;
  list: HydrationResultEntry;
  detail: HydrationResultEntry;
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
  it("renders the editorial series feed with stats, covers, statuses and no card grid", async () => {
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
    expect(container.querySelector('[data-visually-hidden="true"]')).toBeNull();
    expect(container.textContent).toContain("共 2 个专栏 · 累计 5 篇公开章节");
    expect(container.querySelectorAll(".tabular-nums").length).toBeGreaterThanOrEqual(3);
    expect(html).not.toContain("md:grid-cols-2");
    expect(html).not.toContain("series-list-grid");
    expect(container.querySelector('[data-testid="series-list"]')).toBeTruthy();

    expect(html).toContain("hover:bg-vb-surface-muted/50");
    expect(html).toContain("w-[72px] h-[94px]");
    expect(html).toContain("sm:w-[80px] sm:h-[104px]");
    expect(html).toContain("text-base sm:text-lg font-semibold");
    expect(html).toContain("line-clamp-2 text-sm text-vb-ink-secondary leading-relaxed");
    expect(html).toContain("group-hover:translate-x-0.5");
    expect(container.textContent).toContain("阅读目录");

    const firstCard = container.querySelector('[data-testid="series-card-frontend-visual-craft"]');
    expect(firstCard?.getAttribute("href")).toBe("/series/frontend-visual-craft");
    const cover = firstCard?.querySelector("img");
    expect(cover?.getAttribute("src")).toBe("/static/img/series-cover.png");
    expect(cover?.getAttribute("loading")).toBe("lazy");
    expect(cover?.getAttribute("decoding")).toBe("async");
    expect(cover?.getAttribute("class")).toContain("object-cover");
    expect(firstCard?.textContent).toContain("Visual Craft");
    expect(firstCard?.textContent).toContain("共 5 篇章节");
    expect(firstCard?.textContent).toContain("更新于 2026-12-10");
    expect(firstCard?.textContent).toContain("连载中");

    const secondCard = container.querySelector('[data-testid="series-card-systems-notes"]');
    const fallback = secondCard?.querySelector('[data-testid="series-cover-fallback-systems-notes"]');
    const fallbackText = fallback?.textContent ?? "";
    expect(fallback).toBeTruthy();
    expect(["indigo", "emerald", "amber", "rose", "teal", "plum"]).toContain(
      fallback?.getAttribute("data-palette"),
    );
    expect(["arcs", "grid", "waves", "facets"]).toContain(fallback?.getAttribute("data-motif"));
    expect(fallback?.getAttribute("data-variant")).toBe("list");
    expect(fallback?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(fallbackText).toContain("SN");
    expect(fallbackText).toContain("SYSTEMS NOTES");
    expect(fallbackText).not.toContain("SERIES");
    expect(fallbackText).not.toMatch(/\b0?2\b/);
    expect(secondCard?.querySelector("img")).toBeNull();
    expect(secondCard?.textContent).toContain("共 0 篇章节");
    expect(secondCard?.textContent).not.toContain("更新于");
    expect(secondCard?.textContent).toContain("筹备更新中");

    const searchInput = container.querySelector('input[aria-label="搜索专栏"]');
    expect(searchInput).toBeTruthy();
    const sortButtons = Array.from(container.querySelectorAll('[data-testid^="series-sort-"]'));
    expect(sortButtons).toHaveLength(3);
    expect(sortButtons.map((button) => button.textContent?.trim())).toEqual([
      "默认排序",
      "最近更新",
      "章节最多",
    ]);
    expect(container.querySelector('[data-testid="series-sort-default"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-testid="series-sort-recent"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('[data-testid="series-sort-chapters"]')?.getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelectorAll('svg[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it("keeps fallback cover palettes, motifs and monograms deterministic across renders", async () => {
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

    const container = parseHtml(first);
    const covers = Array.from(
      container.querySelectorAll('[data-testid^="series-cover-fallback-"]'),
    );
    expect(covers).toHaveLength(2);
    expect(covers.map((cover) => cover.getAttribute("data-palette"))).toEqual([
      "indigo",
      "teal",
    ]);
    expect(covers.map((cover) => cover.getAttribute("data-motif"))).toEqual(["arcs", "facets"]);
    expect(covers[0]?.textContent).toContain("ON");
    expect(covers[1]?.textContent).toContain("TW");
  });

  it("renders deterministic book-cover themes, motifs and monograms across title shapes", async () => {
    const SeriesFallbackCover = (await import("../components/SeriesFallbackCover")).default;
    const palettes = ["indigo", "emerald", "amber", "rose", "teal", "plum"];
    const motifs = ["arcs", "grid", "waves", "facets"];
    const seenPalettes = new Set<string | null>();
    const seenMotifs = new Set<string | null>();

    for (let index = 0; index < 48; index += 1) {
      const suffix = `${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(
        97 + Math.floor(index / 26),
      )}`;
      const html = renderToStaticMarkup(
        <SeriesFallbackCover title={`Topic ${suffix}`} slug={`catalog-${suffix}`} variant="list" />,
      );
      const cover = parseHtml(html).firstElementChild;
      const palette = cover?.getAttribute("data-palette") ?? null;
      const motif = cover?.getAttribute("data-motif") ?? null;
      expect(palettes).toContain(palette);
      expect(motifs).toContain(motif);
      expect(cover?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
      expect(cover?.textContent ?? "").not.toContain("SERIES");
      expect(cover?.textContent ?? "").not.toMatch(/\p{Nd}/u);
      seenPalettes.add(palette);
      seenMotifs.add(motif);
    }

    expect(seenPalettes.size).toBe(palettes.length);
    expect(seenMotifs.size).toBe(motifs.length);

    const stableHtml = renderToStaticMarkup(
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
    const renamedHtml = renderToStaticMarkup(
      <SeriesFallbackCover
        title="Beta Notes"
        slug="stable-series"
        variant="detail"
        articleCount={4}
      />,
    );
    expect(stableHtml).toBe(repeatedHtml);
    const stableCover = parseHtml(stableHtml).firstElementChild;
    const renamedCover = parseHtml(renamedHtml).firstElementChild;
    expect(stableCover?.getAttribute("data-palette")).toBe(renamedCover?.getAttribute("data-palette"));
    expect(stableCover?.getAttribute("data-motif")).toBe(renamedCover?.getAttribute("data-motif"));

    const monogramCases = [
      { title: "前端视觉工艺", slug: "frontend-visual", expected: "前端" },
      { title: "2026 系统笔记", slug: "systems-notes", expected: "系统" },
      { title: "𠮷野家", slug: "extended-han", expected: "𠮷野" },
      { title: "Visual Craft", slug: "visual-craft", expected: "VC" },
      { title: "VanBlog", slug: "vanblog", expected: "VB" },
      { title: "01. AI Systems", slug: "punctuation-prefix", expected: "AI" },
      { title: "２０２６ AI Systems", slug: "fullwidth-prefix", expected: "AI" },
      { title: "书", slug: "single-han", expected: "书" },
      { title: "2026 !!!", slug: "empty-title", expected: "集" },
      { title: "２０２６ !!!", slug: "fullwidth-empty", expected: "集" },
    ];
    for (const entry of monogramCases) {
      const cover = parseHtml(
        renderToStaticMarkup(
          <SeriesFallbackCover title={entry.title} slug={entry.slug} variant="list" />,
        ),
      ).firstElementChild;
      const text = cover?.textContent ?? "";
      expect(text).toContain(entry.expected);
      expect(text).not.toContain("SERIES");
      expect(text).not.toMatch(/\p{Nd}/u);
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
    ];
    const { container } = await mount(
      <SeriesListPage layoutProps={layoutProps} authorCardProps={{} as any} items={items} />,
    );
    const input = container.querySelector('input[aria-label="搜索专栏"]') as HTMLInputElement;
    expect(cardSlugs(container)).toEqual(["alpha", "beta", "gamma"]);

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
    expect(cardSlugs(container)).toEqual(["alpha", "beta", "gamma"]);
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

  it("renders the book-style detail hero, reading entry, chapter badges and pagination", async () => {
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
            position: 1,
            contentFormat: "markdown",
            tags: ["TypeScript", "Design"],
            createdAt: "2026-12-08T00:00:00.000Z",
          }),
          makeChapter({
            id: 102,
            title: "Chapter Beta",
            pathname: "chapter-beta",
            position: 2,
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

    expect(container.querySelector('[data-testid="series-detail-hero"]')).toBeTruthy();
    const cover = container.querySelector('[data-testid="series-detail-hero"] img');
    expect(cover?.getAttribute("src")).toBe("/static/img/series-cover.png");
    expect(cover?.getAttribute("loading")).toBe("lazy");
    expect(cover?.getAttribute("decoding")).toBe("async");
    expect(container.querySelector('[data-testid="series-detail-desc"]')?.textContent).toBe(
      "Design tokens and motion notes",
    );
    expect(container.textContent).toContain("共 2 篇公开章节");
    expect(container.textContent).toContain("更新于 2026-12-10");

    const start = container.querySelector('[data-testid="series-start-reading"]');
    expect(start?.textContent?.trim()).toBe("从第 1 篇开始阅读 →");
    expect(start?.getAttribute("href")).toBe("/post/chapter-alpha");
    expect(start?.getAttribute("target")).toBe("_blank");

    const filterInput = container.querySelector('input[aria-label="筛选本专栏章节"]');
    expect(filterInput).toBeTruthy();
    expect(filterInput?.getAttribute("placeholder")).toBe("筛选本专栏章节");

    const list = container.querySelector('[data-testid="series-chapters-list"]');
    expect(list?.className).toContain("list-none");
    expect(list?.getAttribute("style")).toContain("list-style:none");

    const first = container.querySelector('[data-testid="series-chapter-link-1"]');
    expect(first?.getAttribute("href")).toBe("/post/chapter-alpha");
    expect(first?.getAttribute("target")).toBe("_blank");
    expect(first?.textContent).toContain("01");
    expect(first?.textContent).toContain("Chapter Alpha");
    expect(first?.textContent).toContain("TypeScript");
    expect(first?.textContent).toContain("Design");
    expect(first?.textContent).toContain("2026-12-08");

    const second = container.querySelector('[data-testid="series-chapter-link-2"]');
    expect(second?.textContent).toContain("02");
    expect(second?.textContent).toContain("Chapter Beta");
    expect(second?.textContent).toContain("HTML 作品");
    expect(second?.textContent).toContain("2026-12-09");
    expect(html).toContain(">01<");
    expect(html).toContain(">02<");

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
    expect(["indigo", "emerald", "amber", "rose", "teal", "plum"]).toContain(
      fallback?.getAttribute("data-palette"),
    );
    expect(["arcs", "grid", "waves", "facets"]).toContain(fallback?.getAttribute("data-motif"));
    expect(fallback?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(fallbackText).toContain("FS");
    expect(fallbackText).toContain("Fallback Series");
    expect(fallbackText).toContain("专栏合集");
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
    expect(singleFallbackText).toContain("Visual Craft");
    expect(singleFallbackText).toContain("1 篇");
    expect(singleFallbackText).not.toContain("专栏合集");
    expect(singleContainer.querySelector('input[aria-label="筛选本专栏章节"]')).toBeNull();
    expect(singleContainer.querySelector('[data-testid="series-chapter-link-1"]')?.textContent).toContain("01");
  });

  it("wraps long unbroken fallback cover titles while keeping the three-line clamp", async () => {
    const SeriesDetailPage = await loadDetailPage();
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
    const titleNode = Array.from(fallback?.querySelectorAll("span") ?? []).find(
      (node) => node.textContent === longTitle,
    );
    expect(titleNode).toBeTruthy();
    expect(titleNode?.className).toContain("line-clamp-3");
    expect(titleNode?.className).toContain("[overflow-wrap:anywhere]");
    expect(fallback?.textContent).toContain(longTitle);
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
      expect(ssrListCover?.getAttribute("data-palette")).toBeTruthy();
      expect(ssrListCover?.getAttribute("data-motif")).toBeTruthy();
      expect(ssrListCover?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
      expect(ssrDetailCover?.getAttribute("data-palette")).toBe(
        ssrListCover?.getAttribute("data-palette"),
      );
      expect(ssrDetailCover?.getAttribute("data-motif")).toBe(
        ssrListCover?.getAttribute("data-motif"),
      );
      expect(ssrDetailCover?.textContent).toContain("Cross Timezone");
      expect(ssrDetailCover?.textContent).toContain("1 篇");
      expect(ssrListText).toContain("更新于 2026-12-10");
      expect(ssrListText).not.toContain("2026-12-09");
      expect(ssrDetailText).toContain("更新于 2026-12-10");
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
      expect(hydration.list.consoleErrors).toEqual([]);
      expect(hydration.detail.errors).toEqual([]);
      expect(hydration.detail.consoleErrors).toEqual([]);
      expect(hydration.list.cover).toEqual({
        testId: "series-cover-fallback-cross-timezone-series",
        palette: ssrListCover?.getAttribute("data-palette"),
        motif: ssrListCover?.getAttribute("data-motif"),
        className: ssrListCover?.getAttribute("class"),
      });
      expect(hydration.detail.cover).toEqual({
        testId: "series-detail-cover-fallback",
        palette: ssrDetailCover?.getAttribute("data-palette"),
        motif: ssrDetailCover?.getAttribute("data-motif"),
        className: ssrDetailCover?.getAttribute("class"),
      });
      expect(hydration.list.text).toContain("Cross Timezone");
      expect(hydration.detail.text).toContain("Cross Timezone");
      expect(hydration.detail.text).toContain("1 篇");
      expect(hydration.list.text).toContain("更新于 2026-12-10");
      expect(hydration.list.text).not.toContain("2026-12-09");
      expect(hydration.detail.text).toContain("更新于 2026-12-10");
      expect(hydration.detail.text).toContain("2026-12-08");
      expect(hydration.detail.text).not.toContain("2026-12-09");
    },
    30000,
  );

  it(
    "reports hydration warnings when SSR and client cover attributes diverge",
    () => {
      const ssr = runTimezoneChild<SsrTimezoneResult>("ssr", "Asia/Shanghai");
      const mutations: Array<{ attribute: string; mutate: (html: string) => string }> = [
        {
          attribute: "data-palette",
          mutate: (html) =>
            html.replace(/data-palette="[^"]*"/, 'data-palette="hydration-mismatch"'),
        },
        {
          attribute: "data-motif",
          mutate: (html) =>
            html.replace(/data-motif="[^"]*"/, 'data-motif="hydration-mismatch"'),
        },
        {
          attribute: "class",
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
        const warnings = [
          output.stderr,
          ...output.data.list.errors,
          ...output.data.list.consoleErrors,
          ...output.data.detail.errors,
          ...output.data.detail.consoleErrors,
        ].join("\n");
        expect(warnings).toContain(mutation.attribute);
        expect(output.data.list.consoleErrors).toEqual([]);
        expect(output.data.detail.errors.concat(output.data.detail.consoleErrors).length).toBeGreaterThan(0);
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
