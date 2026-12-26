"use client";

import React, { useMemo, useState } from "react";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import Link from "../components/Link";
import { getTarget } from "../components/Link/tools";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
import SeriesFallbackCover from "../components/SeriesFallbackCover";
import type { LayoutProps } from "../utils/getLayoutProps";
import { getArticlePath } from "../utils/getArticlePath";
import type { PublicSeriesChapterItem, PublicSeriesSummary } from "../api/series";
import styles from "../styles/directory.module.css";

dayjs.extend(utc);

export interface SeriesDetailPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  series: PublicSeriesSummary;
  items: PublicSeriesChapterItem[];
  total: number;
  page: number;
  pageSize: number;
}

function formatSeriesDate(raw?: string | null): string {
  const value = raw?.trim();
  if (!value) return "";
  const parsed = dayjs.utc(value);
  return parsed.isValid() ? parsed.format("YYYY-MM-DD") : "";
}

function getSeriesOrdinal(series: PublicSeriesSummary): number {
  const raw = Number(series.sortOrder);
  if (Number.isFinite(raw) && raw >= 0) return Math.trunc(raw) + 1;
  return 1;
}

export default function SeriesDetailPage(props: SeriesDetailPageProps) {
  const { series, items, total, page, pageSize } = props;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const linkTarget = getTarget(props.layoutProps.openArticleLinksInNewWindow === "true");
  const filterScope = `${series.id}:${series.slug}:${page}`;
  const [chapterFilter, setChapterFilter] = useState(() => ({ scope: filterScope, keyword: "" }));
  const chapterKeyword = chapterFilter.scope === filterScope ? chapterFilter.keyword : "";
  const updateChapterKeyword = (keyword: string) => {
    setChapterFilter({ scope: filterScope, keyword });
  };
  const normalizedChapterKeyword = chapterKeyword.trim().toLowerCase();

  const updatedLabel = formatSeriesDate(series.updatedAt);
  const publishedCount = Number.isFinite(Number(series.publishedCount))
    ? Number(series.publishedCount)
    : 0;
  const seriesOrdinal = getSeriesOrdinal(series);

  const chapterEntries = useMemo(
    () => items.map((item, index) => ({ item, position: item.position || index + 1 })),
    [items],
  );

  const filteredEntries = useMemo(() => {
    if (!normalizedChapterKeyword) return chapterEntries;
    return chapterEntries.filter(({ item }) => {
      const title = (item.title || "").toLowerCase();
      if (title.includes(normalizedChapterKeyword)) return true;
      return (item.tags || []).some((tag) => tag.toLowerCase().includes(normalizedChapterKeyword));
    });
  }, [chapterEntries, normalizedChapterKeyword]);

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title={series.title}
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <Link
          href="/series"
          className={`${styles.back} inline-flex items-center gap-1 font-medium transition-colors hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60 focus-visible:ring-offset-2`}
        >
          ← 返回全部专栏
        </Link>

        <div
          className={`${styles.seriesHero} mb-6 flex flex-col gap-5 rounded-2xl border border-vb-border bg-vb-surface-muted/30 p-4 sm:flex-row sm:items-start sm:gap-6 sm:p-5`}
          data-testid="series-detail-hero"
        >
          <div className="relative h-40 w-32 shrink-0 overflow-hidden rounded-xl border border-vb-border bg-vb-surface-muted shadow-sm sm:h-44 sm:w-36">
            {series.coverImage ? (
              <img
                src={series.coverImage}
                alt={series.title}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              <SeriesFallbackCover ordinal={seriesOrdinal} testId="series-detail-cover-fallback" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <SectionHeading
              kind="series"
              title={series.title}
              meta={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    共 <span className="tabular-nums">{publishedCount}</span> 篇公开章节
                  </span>
                  {updatedLabel && (
                    <span>
                      <span aria-hidden="true">·</span>
                      {" 更新于 "}
                      <span className="tabular-nums">{updatedLabel}</span>
                    </span>
                  )}
                </span>
              }
            />

            {series.description && (
              <p
                className="mb-4 text-sm leading-relaxed text-vb-ink-secondary sm:text-[15px]"
                data-testid="series-detail-desc"
              >
                {series.description}
              </p>
            )}

            {items.length > 0 && (
              <Link
                href={`/post/${getArticlePath(items[0])}`}
                target={linkTarget}
                data-testid="series-start-reading"
                className="inline-flex items-center gap-2 rounded-full border border-vb-accent/40 bg-vb-accent/10 px-4 py-2 text-sm font-medium text-vb-accent transition-colors duration-200 hover:border-vb-accent hover:bg-vb-accent hover:text-vb-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-vb-surface"
              >
                从第 1 篇开始阅读 →
              </Link>
            )}
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-vb-ink">章节目录</h2>
            {normalizedChapterKeyword && (
              <p className="mt-0.5 text-xs text-vb-ink-muted tabular-nums" aria-live="polite">
                {`匹配 ${filteredEntries.length} 篇章节`}
              </p>
            )}
          </div>

          {items.length >= 2 && (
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
                value={chapterKeyword}
                onChange={(event) => updateChapterKeyword(event.target.value)}
                placeholder="筛选本专栏章节"
                aria-label="筛选本专栏章节"
                data-testid="series-chapter-filter-input"
              />
              {chapterKeyword && (
                <button
                  type="button"
                  aria-label="清空章节筛选"
                  onClick={() => updateChapterKeyword("")}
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
          )}
        </div>

        <ol
          className="m-0 list-none overflow-hidden rounded-xl border border-vb-border p-0"
          style={{ listStyle: "none" }}
          data-testid="series-chapters-list"
        >
          {filteredEntries.length === 0 ? (
            <li
              className="flex flex-col items-center gap-3 px-4 py-10 text-center"
              data-testid="series-chapter-empty"
              data-empty-reason={items.length === 0 ? "empty" : "filter"}
              aria-live="polite"
            >
              <p className="text-sm text-vb-ink-secondary">
                {items.length === 0
                  ? "暂无公开章节。"
                  : `没有找到与「${chapterKeyword.trim()}」匹配的章节。`}
              </p>
              {items.length > 0 && normalizedChapterKeyword && (
                <button
                  type="button"
                  onClick={() => updateChapterKeyword("")}
                  className="rounded-full border border-vb-border bg-vb-surface px-4 py-1.5 text-xs font-medium text-vb-ink transition-colors hover:border-vb-accent hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60"
                >
                  清空筛选
                </button>
              )}
            </li>
          ) : (
            filteredEntries.map(({ item, position }) => {
              const tags = item.tags || [];
              const positionLabel = String(position).padStart(2, "0");
              const dateLabel = formatSeriesDate(item.createdAt);

              return (
                <li key={item.id} className="border-b border-vb-border/60 last:border-b-0">
                  <Link
                    href={`/post/${getArticlePath(item)}`}
                    target={linkTarget}
                    title={item.title}
                    data-testid={`series-chapter-link-${position}`}
                    className="group flex flex-nowrap items-center justify-between gap-3 px-3 py-3.5 transition-colors duration-200 hover:bg-vb-surface-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vb-accent/60 sm:gap-4 sm:px-4"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                      <span
                        aria-hidden="true"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-vb-border bg-vb-surface-muted font-vb-mono text-xs font-semibold leading-none text-vb-ink-muted tabular-nums transition-colors group-hover:border-vb-accent/40 group-hover:bg-vb-accent/10 group-hover:text-vb-accent"
                      >
                        {positionLabel}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-medium text-vb-ink transition-colors group-hover:text-vb-accent sm:text-[15px]">
                            {item.title}
                          </span>
                          {item.contentFormat === "html" && (
                            <span className="shrink-0 whitespace-nowrap rounded border border-vb-border bg-vb-surface-muted/70 px-1.5 py-0.5 text-[11px] leading-none text-vb-ink-muted">
                              HTML 作品
                            </span>
                          )}
                        </div>
                        {tags.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {tags.map((tag) => (
                              <span className={`${styles.postTag} text-[11px] leading-none`} key={`tag-${tag}`}>
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <time
                      className="shrink-0 whitespace-nowrap text-xs leading-none text-vb-ink-muted tabular-nums"
                      dateTime={item.createdAt}
                    >
                      {dateLabel}
                    </time>
                  </Link>
                </li>
              );
            })
          )}
        </ol>

        {totalPages > 1 && (
          <nav
            aria-label="专栏分页"
            className="mt-6 flex items-center justify-between gap-4 border-t border-vb-border pt-4 text-sm text-vb-ink-secondary"
          >
            {page > 1 ? (
              <Link
                href={`/series/${encodeURIComponent(series.slug)}?page=${page - 1}`}
                className="rounded-full border border-vb-border px-3 py-1.5 text-xs transition-colors hover:border-vb-accent hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60"
              >
                上一页
              </Link>
            ) : (
              <span className="rounded-full border border-vb-border/60 px-3 py-1.5 text-xs opacity-40">
                上一页
              </span>
            )}
            <span className="tabular-nums text-xs sm:text-sm">
              {`第 ${page} / ${totalPages} 页`}
            </span>
            {page < totalPages ? (
              <Link
                href={`/series/${encodeURIComponent(series.slug)}?page=${page + 1}`}
                className="rounded-full border border-vb-border px-3 py-1.5 text-xs transition-colors hover:border-vb-accent hover:text-vb-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent/60"
              >
                下一页
              </Link>
            ) : (
              <span className="rounded-full border border-vb-border/60 px-3 py-1.5 text-xs opacity-40">
                下一页
              </span>
            )}
          </nav>
        )}
      </section>
    </Layout>
  );
}
