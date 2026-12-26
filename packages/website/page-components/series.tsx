"use client";

import React, { useMemo, useState } from "react";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import Link from "../components/Link";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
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
  const normalizedKeyword = keyword.trim().toLowerCase();

  const totalChapters = useMemo(
    () => props.items.reduce((sum, item) => sum + toFiniteNumber(item.publishedCount), 0),
    [props.items],
  );

  const sourceIndexByItem = useMemo(
    () => new Map(props.items.map((item, index) => [item, index])),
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
    return sortSeries(filtered, sortMode);
  }, [normalizedKeyword, props.items, sortMode]);

  const hasSourceItems = props.items.length > 0;
  const isEmpty = visibleItems.length === 0;

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="专栏"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <div className={styles.seriesHeader}>
          <SectionHeading
            kind="series"
            title="专栏"
            meta={
              <span>
                {"共 "}
                <span className="tabular-nums">{props.items.length}</span>
                {" 个专栏 · 累计 "}
                <span className="tabular-nums">{totalChapters}</span>
                {" 篇公开章节"}
              </span>
            }
          />

          {hasSourceItems && (
            <div
              className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center"
              data-testid="series-toolbar"
            >
              <div className={`${styles.seriesSearch} w-full sm:w-56`} role="search">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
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
                  <button
                    type="button"
                    aria-label="清空搜索关键词"
                    onClick={() => setKeyword("")}
                  >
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

              <div className={`${styles.seriesSort} self-start`} role="group" aria-label="专栏排序">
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
        </div>

        {isEmpty ? (
          <div
            className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-vb-border bg-vb-surface-muted/30 px-4 py-12 text-center"
            data-testid="series-empty-state"
            data-empty-reason={!hasSourceItems ? (props.unavailable ? "unavailable" : "empty") : "filter"}
            aria-live="polite"
          >
            <p className="text-sm text-vb-ink-secondary">
              {!hasSourceItems
                ? props.unavailable
                  ? "暂时无法加载专栏列表，请稍后重试。"
                  : "暂无已发布的专栏。"
                : `没有找到与「${keyword.trim()}」匹配的专栏。`}
            </p>
            {hasSourceItems && normalizedKeyword && (
              <button
                type="button"
                onClick={() => setKeyword("")}
                className="rounded-full border border-vb-border bg-vb-surface px-4 py-1.5 text-xs font-medium text-vb-ink transition-colors hover:border-vb-accent hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60"
              >
                清空筛选
              </button>
            )}
          </div>
        ) : (
          <ul
            className="m-0 flex list-none flex-col divide-y divide-vb-border/70 border-y border-vb-border p-0"
            style={{ listStyle: "none" }}
            data-testid="series-list"
          >
            {visibleItems.map((series) => {
              const updatedLabel = formatSeriesDate(series.updatedAt);
              const publishedCount = toFiniteNumber(series.publishedCount);
              const hasChapters = publishedCount > 0;
              const sourceIndex = sourceIndexByItem.get(series) ?? 0;

              return (
                <li key={series.id}>
                  <Link
                    href={`/series/${encodeURIComponent(series.slug)}`}
                    data-testid={`series-card-${series.slug}`}
                    className="group relative flex items-start gap-3 px-1 py-4 transition-colors duration-200 hover:bg-vb-surface-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vb-accent/60 sm:items-center sm:gap-5 sm:px-3 sm:py-5"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-3 left-0 w-[3px] rounded-full bg-vb-accent opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                    />

                    <div className="relative w-20 h-24 shrink-0 overflow-hidden rounded-lg border border-vb-border bg-vb-surface-muted shadow-sm sm:w-28 sm:h-20">
                      {series.coverImage ? (
                        <img
                          src={series.coverImage}
                          alt={series.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <SeriesFallbackCover
                          ordinal={sourceIndex + 1}
                          testId={`series-cover-fallback-${series.slug}`}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h2 className="text-base sm:text-lg font-semibold line-clamp-2 leading-snug text-vb-ink transition-colors duration-200 group-hover:text-vb-accent">
                        {series.title}
                      </h2>
                      {series.description && (
                        <p className="mt-1.5 line-clamp-2 text-sm text-vb-ink-secondary leading-relaxed">
                          {series.description}
                        </p>
                      )}
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-vb-ink-muted sm:mt-3">
                        <span className="tabular-nums">{`共 ${publishedCount} 篇章节`}</span>
                        {updatedLabel && <span className="tabular-nums">{`更新于 ${updatedLabel}`}</span>}
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${
                            hasChapters
                              ? "border-vb-accent/30 bg-vb-accent/10 text-vb-accent"
                              : "border-vb-border bg-vb-surface-muted/70 text-vb-ink-muted"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${hasChapters ? "bg-vb-accent" : "bg-vb-ink-muted/60"}`}
                          />
                          {hasChapters ? "连载中" : "筹备更新中"}
                        </span>
                        <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-vb-ink-secondary transition-colors group-hover:text-vb-accent sm:hidden">
                          {"阅读目录 "}
                          <span
                            aria-hidden="true"
                            className="transition-transform duration-200 group-hover:translate-x-0.5"
                          >
                            →
                          </span>
                        </span>
                      </div>
                    </div>

                    <span className="hidden shrink-0 items-center gap-1 rounded-full border border-vb-border bg-vb-surface px-3 py-1.5 text-xs font-medium text-vb-ink-secondary transition-colors duration-200 group-hover:border-vb-accent/50 group-hover:text-vb-accent sm:inline-flex">
                      {"阅读目录 "}
                      <span
                        aria-hidden="true"
                        className="transition-transform duration-200 group-hover:translate-x-0.5"
                      >
                        →
                      </span>
                    </span>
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
