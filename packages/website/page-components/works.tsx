"use client";

import React from "react";
import Link from "../components/Link";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicWorkItem } from "../api/works";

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

const FALLBACK_GRADIENTS = [
  "linear-gradient(135deg, rgba(37, 99, 235, 0.22), rgba(14, 165, 233, 0.16))",
  "linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(6, 182, 212, 0.16))",
  "linear-gradient(135deg, rgba(139, 92, 246, 0.22), rgba(236, 72, 153, 0.16))",
  "linear-gradient(135deg, rgba(245, 158, 11, 0.22), rgba(249, 115, 22, 0.16))",
  "linear-gradient(135deg, rgba(99, 102, 241, 0.22), rgba(45, 212, 191, 0.16))",
];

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
  const availableTags = Array.from(
    new Set(props.items.flatMap((item) => (Array.isArray(item.tags) ? item.tags : []))),
  ).slice(0, 16);

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="作品"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className="vb-surface-card card-shadow p-4 sm:p-6">
        <SectionHeading
          kind="works"
          title="作品"
          meta={`共 ${props.total} 件作品`}
        />

        {(props.activeTag || props.activeCategory || availableTags.length > 0) && (
          <div className="mb-5 flex flex-wrap items-center gap-2 text-xs" data-testid="works-filter-bar">
            <Link
              href="/works"
              className={`rounded-full border px-3 py-1 transition-colors ${
                !props.activeTag && !props.activeCategory
                  ? "border-vb-accent bg-vb-accent text-white"
                  : "border-vb-border bg-vb-surface text-vb-ink-secondary hover:border-vb-accent hover:text-vb-ink"
              }`}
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
            {availableTags
              .filter((tag) => tag !== props.activeTag)
              .map((tag) => (
                <Link
                  key={tag}
                  href={buildWorksFilterHref({ tag, category: props.activeCategory })}
                  className="rounded-full border border-vb-border bg-vb-surface px-3 py-1 text-vb-ink-secondary transition-colors hover:border-vb-accent hover:text-vb-accent"
                >
                  {tag}
                </Link>
              ))}
          </div>
        )}

        {props.items.length === 0 ? (
          <div className="py-12 text-center text-sm text-vb-ink-muted" data-testid="works-empty-state">
            {props.unavailable ? "暂时无法加载作品列表，请稍后重试。" : "暂无可展示的交互作品。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="works-gallery-grid">
            {props.items.map((work) => {
              const targetSegment = work.path || work.pathname || String(work.id);
              const detailHref = `/post/${encodeURIComponent(targetSegment)}`;
              const gradient = FALLBACK_GRADIENTS[Math.abs(Number(work.id || 0)) % FALLBACK_GRADIENTS.length];
              const dateLabel = formatDateLabel(work.createdAt);

              return (
                <article
                  key={work.id}
                  data-testid={`work-card-${work.id}`}
                  className="group flex flex-col overflow-hidden rounded-xl border border-vb-border bg-vb-surface transition-all hover:border-vb-accent hover:shadow-md"
                >
                  <Link href={detailHref} className="block aspect-[16/9] w-full overflow-hidden bg-vb-surface-muted">
                    {work.coverImage ? (
                      <img
                        src={work.coverImage}
                        alt={work.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div
                        className="flex h-full w-full flex-col justify-between p-4"
                        style={{ backgroundImage: gradient }}
                      >
                        <div className="flex items-center justify-between text-[11px] font-medium text-vb-ink-secondary">
                          <span className="rounded-full border border-vb-border/70 bg-vb-surface/75 px-2.5 py-0.5 backdrop-blur-sm">
                            HTML 作品
                          </span>
                          {work.category && (
                            <span className="truncate rounded-full bg-vb-surface/65 px-2.5 py-0.5 text-vb-ink-muted">
                              {work.category}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs text-vb-ink-muted/90 line-clamp-1">
                          /post/{targetSegment}
                        </div>
                      </div>
                    )}
                  </Link>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <Link href={detailHref} className="flex-1">
                          <h2 className="text-base font-semibold text-vb-ink transition-colors group-hover:text-vb-accent line-clamp-2">
                            {work.title}
                          </h2>
                        </Link>
                      </div>
                      {work.summary && (
                        <p className="mt-2 text-sm leading-relaxed text-vb-ink-secondary line-clamp-3">
                          {work.summary}
                        </p>
                      )}
                      {Array.isArray(work.tags) && work.tags.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {work.tags.slice(0, 5).map((tag) => (
                            <Link
                              key={tag}
                              href={buildWorksFilterHref({ tag, category: props.activeCategory })}
                              className="rounded-md border border-vb-border bg-vb-surface-muted px-2 py-0.5 text-[11px] text-vb-ink-muted transition-colors hover:border-vb-accent hover:text-vb-accent"
                            >
                              {tag}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-vb-border pt-2.5 text-xs text-vb-ink-muted">
                      <span className="tabular-nums">{dateLabel}</span>
                      <Link href={detailHref} className="font-medium text-vb-accent hover:underline">
                        进入交互体验 →
                      </Link>
                    </div>
                  </div>
                </article>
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
