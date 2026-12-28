"use client";

import React from "react";
import Link from "../components/Link";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicWorkItem } from "../api/works";
import styles from "../styles/directory.module.css";

export interface WorksPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  items: PublicWorkItem[];
  total: number;
  page: number;
  pageSize: number;
  activeTag?: string;
  activeCategory?: string;
  unavailable?: boolean;
}

const WORKS_FALLBACK_GRADIENT =
  "linear-gradient(135deg, rgb(var(--vb-color-surface-muted-rgb) / 0.55) 0%, rgb(var(--vb-color-accent-rgb) / 0.1) 100%)";

function buildWorksFilterHref(params: { page?: number; tag?: string; category?: string }): string {
  const search = new URLSearchParams();
  if (params.page && params.page > 1) {
    search.set("page", String(params.page));
  }
  if (params.tag) {
    search.set("tag", params.tag);
  }
  if (params.category) {
    search.set("category", params.category);
  }
  const qs = search.toString();
  return qs ? `/works?${qs}` : "/works";
}

function formatDateLabel(raw?: string): string {
  if (!raw) return "";
  const time = Date.parse(raw);
  if (Number.isNaN(time)) return "";
  return new Date(time).toISOString().slice(0, 10);
}

export default function WorksPage(props: WorksPageProps) {
  const totalPages = Math.max(1, Math.ceil((props.total || 0) / Math.max(1, props.pageSize || 18)));
  const currentPage = Math.min(Math.max(1, props.page || 1), totalPages);

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="作品"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <SectionHeading
          kind="works"
          title="作品"
          meta={`共 ${props.total} 件作品`}
        />

        {(props.activeTag || props.activeCategory) && (
          <div className="mb-5 flex flex-wrap items-center gap-2 text-xs" data-testid="works-filter-bar">
            <Link
              href="/works"
              className="rounded-full border border-vb-border bg-vb-surface px-3 py-1 text-vb-ink-secondary transition-colors hover:border-vb-accent hover:text-vb-ink"
            >
              全部作品
            </Link>
            {props.activeCategory && (
              <Link
                href={buildWorksFilterHref({ tag: props.activeTag })}
                className="rounded-full border border-vb-accent bg-vb-accent/10 px-3 py-1 text-vb-accent"
              >
                分类: {props.activeCategory} ×
              </Link>
            )}
            {props.activeTag && (
              <Link
                href={buildWorksFilterHref({ category: props.activeCategory })}
                className="rounded-full border border-vb-accent bg-vb-accent/10 px-3 py-1 text-vb-accent"
              >
                标签: {props.activeTag} ×
              </Link>
            )}
          </div>
        )}

        {props.items.length === 0 ? (
          <div className="py-12 text-center text-sm text-vb-ink-muted" data-testid="works-empty-state">
            {props.unavailable ? "暂时无法加载作品列表，请稍后重试。" : "暂无可展示的作品。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="works-gallery-grid">
            {props.items.map((work) => {
              const targetSegment = work.path || work.pathname || String(work.id);
              const detailHref = `/post/${encodeURIComponent(targetSegment)}`;
              const dateLabel = formatDateLabel(work.createdAt);

              return (
                <Link
                  key={work.id}
                  href={detailHref}
                  data-testid={`work-card-${work.id}`}
                  className="group flex flex-col overflow-hidden rounded-vb-md border border-vb-border bg-vb-surface transition-all hover:border-vb-accent hover:shadow-md"
                >
                  <div className="aspect-[16/9] w-full overflow-hidden bg-vb-surface-muted">
                    {work.coverImage ? (
                      <img
                        src={work.coverImage}
                        alt={work.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div
                        className="flex h-full w-full flex-col justify-between overflow-hidden bg-vb-surface p-5"
                        style={{ backgroundImage: WORKS_FALLBACK_GRADIENT }}
                        data-testid={`work-cover-fallback-${work.id}`}
                        aria-hidden="true"
                      >
                        <span className="font-vb-mono text-[11px] font-semibold uppercase leading-none tracking-[0.2em] text-vb-accent">
                          WORKS
                        </span>
                        <span className="line-clamp-2 font-vb-heading text-xl font-semibold leading-snug tracking-tight text-vb-ink">
                          {work.title}
                        </span>
                        <span aria-hidden="true" className="h-[2px] w-8 bg-vb-accent" />
                      </div>
                    )}
                  </div>

                  <div className="flex-1 p-4">
                    <h2 className="text-[15px] font-semibold text-vb-ink transition-colors group-hover:text-vb-accent line-clamp-2">
                      {work.title}
                    </h2>
                    {work.summary && (
                      <p className="mt-2 text-[13px] leading-relaxed text-vb-ink-secondary line-clamp-3">
                        {work.summary}
                      </p>
                    )}
                  </div>

                  {dateLabel && (
                    <div className="flex items-center border-t border-vb-border px-4 py-3 text-xs leading-none text-vb-ink-muted">
                      <span className="tabular-nums">{dateLabel}</span>
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <nav
            aria-label="作品分页导航"
            className="mt-6 flex items-center justify-center gap-3 border-t border-vb-border pt-4 text-sm"
          >
            {currentPage > 1 && (
              <Link
                href={buildWorksFilterHref({
                  page: currentPage - 1,
                  tag: props.activeTag,
                  category: props.activeCategory,
                })}
                className="rounded-lg border border-vb-border px-3 py-1.5 text-vb-ink-secondary transition-colors hover:border-vb-accent hover:text-vb-accent"
              >
                上一页
              </Link>
            )}
            <span className="tabular-nums text-vb-ink-muted">
              第 {currentPage} / {totalPages} 页
            </span>
            {currentPage < totalPages && (
              <Link
                href={buildWorksFilterHref({
                  page: currentPage + 1,
                  tag: props.activeTag,
                  category: props.activeCategory,
                })}
                className="rounded-lg border border-vb-border px-3 py-1.5 text-vb-ink-secondary transition-colors hover:border-vb-accent hover:text-vb-accent"
              >
                下一页
              </Link>
            )}
          </nav>
        )}
      </section>
    </Layout>
  );
}
