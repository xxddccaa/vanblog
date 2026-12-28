"use client";

import React, { useMemo, useState } from "react";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import Link from "../components/Link";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SeriesFallbackCover from "../components/SeriesFallbackCover";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicSeriesSummary } from "../api/series";
import styles from "../styles/directory.module.css";

dayjs.extend(utc);

export interface SeriesListPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  items: PublicSeriesSummary[];
  unavailable?: boolean;
}

type SeriesSortMode = "default" | "recent" | "chapters";

const SORT_OPTIONS: ReadonlyArray<{ value: SeriesSortMode; label: string }> = [
  { value: "default", label: "默认排序" },
  { value: "recent", label: "最近更新" },
  { value: "chapters", label: "章节最多" },
];

const TOOLBAR_THRESHOLD = 4;

function formatSeriesDate(raw?: string | null): string {
  const value = raw?.trim();
  if (!value) return "";
  const parsed = dayjs.utc(value);
  return parsed.isValid() ? parsed.format("YYYY-MM-DD") : "";
}

function toTimestamp(raw?: string | null): number {
  const value = raw?.trim();
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = dayjs.utc(value);
  return parsed.isValid() ? parsed.valueOf() : Number.NEGATIVE_INFINITY;
}

function toFiniteNumber(raw: unknown): number {
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function sortSeries(items: PublicSeriesSummary[], mode: SeriesSortMode): PublicSeriesSummary[] {
  const indexed = items.map((item, index) => ({ item, index }));
  indexed.sort((left, right) => {
    if (mode === "recent") {
      const leftTime = toTimestamp(left.item.updatedAt);
      const rightTime = toTimestamp(right.item.updatedAt);
      if (leftTime !== rightTime) {
        if (leftTime === Number.NEGATIVE_INFINITY) return 1;
        if (rightTime === Number.NEGATIVE_INFINITY) return -1;
        return rightTime - leftTime;
      }
    } else if (mode === "chapters") {
      const leftCount = toFiniteNumber(left.item.publishedCount);
      const rightCount = toFiniteNumber(right.item.publishedCount);
      if (leftCount !== rightCount) return rightCount - leftCount;
    } else {
      const leftOrder = toFiniteNumber(left.item.sortOrder);
      const rightOrder = toFiniteNumber(right.item.sortOrder);
      if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    }
    return left.index - right.index;
  });
  return indexed.map(({ item }) => item);
}

export default function SeriesListPage(props: SeriesListPageProps) {
  const [keyword, setKeyword] = useState("");
  const [sortMode, setSortMode] = useState<SeriesSortMode>("default");
  const showToolbar = props.items.length > TOOLBAR_THRESHOLD;
  const activeKeyword = showToolbar ? keyword : "";
  const activeSortMode: SeriesSortMode = showToolbar ? sortMode : "default";
  const normalizedKeyword = activeKeyword.trim().toLowerCase();

  const totalChapters = useMemo(
    () => props.items.reduce((sum, item) => sum + toFiniteNumber(item.publishedCount), 0),
    [props.items],
  );

  const visibleItems = useMemo(() => {
    const filtered = normalizedKeyword
      ? props.items.filter((series) => {
          const title = (series.title || "").toLowerCase();
          const description = (series.description || "").toLowerCase();
          return title.includes(normalizedKeyword) || description.includes(normalizedKeyword);
        })
      : props.items;
    return sortSeries(filtered, activeSortMode);
  }, [activeSortMode, normalizedKeyword, props.items]);

  const hasSourceItems = props.items.length > 0;
  const isEmpty = visibleItems.length === 0;

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="专栏"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className="min-w-0" aria-labelledby="series-page-title">
        <header data-section="series" className="mb-5 sm:mb-6">
          <span className="font-vb-mono text-[11px] font-semibold uppercase leading-none tracking-[0.2em] text-vb-accent-hover">
            SERIES
          </span>
          <h1
            id="series-page-title"
            className="mt-2 font-vb-heading text-[30px] font-semibold leading-tight tracking-tight text-vb-ink sm:text-[32px]"
          >
            专栏
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-vb-ink-secondary">
            {"共 "}
            <span className="tabular-nums">{props.items.length}</span>
            {" 个专栏 · 累计 "}
            <span className="tabular-nums">{totalChapters}</span>
            {" 篇公开章节"}
          </p>
        </header>

        {showToolbar && (
          <div
            className="mb-3 flex w-full flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-end"
            data-testid="series-toolbar"
          >
            <div className={`${styles.seriesSearch} w-full sm:w-52`} role="search">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="shrink-0"
              >
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m15.5 15.5 5 5" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索专栏"
                aria-label="搜索专栏"
                data-testid="series-search-input"
              />
              {keyword && (
                <button type="button" aria-label="清空搜索关键词" onClick={() => setKeyword("")}>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              )}
            </div>

            <div className={styles.seriesSort} role="group" aria-label="专栏排序">
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={sortMode === option.value}
                  data-testid={`series-sort-${option.value}`}
                  onClick={() => setSortMode(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isEmpty ? (
          <div
            className="flex flex-col items-center gap-3 rounded-vb-sm border border-dashed border-vb-border px-4 py-12 text-center"
            data-testid="series-empty-state"
            data-empty-reason={!hasSourceItems ? (props.unavailable ? "unavailable" : "empty") : "filter"}
            aria-live="polite"
          >
            <p className="text-sm text-vb-ink-secondary">
              {!hasSourceItems
                ? props.unavailable
                  ? "暂时无法加载专栏列表，请稍后重试。"
                  : "暂无已发布的专栏。"
                : `没有找到与「${activeKeyword.trim()}」匹配的专栏。`}
            </p>
            {hasSourceItems && normalizedKeyword && (
              <button
                type="button"
                onClick={() => setKeyword("")}
                className="rounded-vb-sm border border-vb-border bg-vb-surface px-3.5 py-1.5 text-xs font-medium text-vb-ink transition-colors hover:border-vb-accent hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60"
              >
                清空筛选
              </button>
            )}
          </div>
        ) : (
          <ul
            className="m-0 flex list-none flex-col divide-y divide-vb-border border-y border-vb-border p-0"
            style={{ listStyle: "none" }}
            data-testid="series-list"
          >
            {visibleItems.map((series) => {
              const updatedLabel = formatSeriesDate(series.updatedAt);
              const updatedMetaLabel = updatedLabel.replace(/-/g, ".");
              const publishedCount = toFiniteNumber(series.publishedCount);

              return (
                <li key={series.id}>
                  <Link
                    href={`/series/${encodeURIComponent(series.slug)}`}
                    data-testid={`series-card-${series.slug}`}
                    className="group relative flex items-center gap-3 px-3 py-4 transition-colors duration-150 hover:bg-vb-surface-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vb-accent sm:gap-4 sm:px-4 sm:py-5"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-[2px] bg-vb-accent opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                    />

                    <div className="relative aspect-[3/4] w-[64px] shrink-0 overflow-hidden rounded-vb-sm bg-vb-surface-muted sm:w-[76px]">
                      {series.coverImage ? (
                        <img
                          src={series.coverImage}
                          alt={series.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full rounded-[inherit] border border-vb-border bg-vb-surface-muted object-contain"
                        />
                      ) : (
                        <SeriesFallbackCover
                          title={series.title}
                          slug={series.slug}
                          articleCount={series.publishedCount}
                          variant="list"
                          testId={`series-cover-fallback-${series.slug}`}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h2 className="line-clamp-2 text-[18px] font-semibold leading-snug tracking-[-0.01em] text-vb-ink">
                        {series.title}
                      </h2>
                      {series.description && (
                        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-vb-ink-secondary">
                          {series.description}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 self-center whitespace-nowrap font-vb-mono text-[11px] leading-none text-vb-ink-secondary tabular-nums sm:gap-2 sm:text-xs">
                      <span>{`${publishedCount} 篇`}</span>
                      {updatedMetaLabel && (
                        <>
                          <span aria-hidden="true" className="text-vb-ink-secondary">
                            ·
                          </span>
                          <span>{updatedMetaLabel}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="ml-0.5">
                        →
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Layout>
  );
}
