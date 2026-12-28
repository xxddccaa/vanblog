"use client";

import React from "react";
import Link from "../components/Link";
import Layout from "../components/Layout";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import SectionHeading from "../components/SectionHeading";
import TopPinIcon from "../components/TopPinIcon";
import { getTarget } from "../components/Link/tools";
import { getArticlePath } from "../utils/getArticlePath";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicWorkItem, WorkFacets } from "../api/works";
import styles from "../styles/works.module.css";

export type { WorkFacetItem, WorkFacets } from "../api/works";

export interface WorksPageProps {
  layoutProps: LayoutProps;
  authorCardProps?: AuthorCardProps;
  items: PublicWorkItem[];
  total: number;
  page: number;
  pageSize: number;
  activeTag?: string;
  activeCategory?: string;
  unavailable?: boolean;
  facets?: WorkFacets;
}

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
  // Format in UTC so SSR and client hydration produce the same calendar day.
  return new Date(time).toISOString().slice(0, 10);
}

function uniqueTrimmed(values?: string[]): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = String(value || "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export default function WorksPage(props: WorksPageProps) {
  const totalPages = Math.max(
    1,
    Math.ceil((props.total || 0) / Math.max(1, props.pageSize || 18)),
  );
  const currentPage = Math.min(Math.max(1, props.page || 1), totalPages);
  const hasActiveFilter = Boolean(props.activeTag || props.activeCategory);
  const openInNewWindow = props.layoutProps.openArticleLinksInNewWindow === "true";

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="作品"
      sideBar={props.authorCardProps ? <AuthorCard option={props.authorCardProps} /> : null}
    >
      <section className={`vb-surface-card card-shadow ${styles.worksSection}`}>
        <SectionHeading kind="works" title="作品" visuallyHidden />

        {hasActiveFilter && (
          <section
            className={styles.filterToolbar}
            data-testid="works-filter-toolbar"
            aria-label="作品筛选"
          >
            <div className={styles.activeFilterBar} data-testid="works-filter-bar">
              {props.activeCategory && (
                <Link
                  href={buildWorksFilterHref({ tag: props.activeTag })}
                  className={styles.activeFilterChip}
                >
                  分类: {props.activeCategory} ×
                </Link>
              )}
              {props.activeTag && (
                <Link
                  href={buildWorksFilterHref({ category: props.activeCategory })}
                  className={styles.activeFilterChip}
                >
                  标签: {props.activeTag} ×
                </Link>
              )}
              <Link href="/works" className={styles.resetLink}>
                重置筛选
              </Link>
            </div>
          </section>
        )}

        {props.items.length === 0 ? (
          <div className={styles.emptyState} data-testid="works-empty-state">
            {props.unavailable ? (
              <p className={styles.emptyMessage}>暂时无法加载作品列表，请稍后重试。</p>
            ) : hasActiveFilter ? (
              <>
                <p className={styles.emptyMessage}>当前筛选条件下暂无作品。</p>
                <Link href="/works" className={styles.emptyAction}>
                  查看全部作品
                </Link>
              </>
            ) : (
              <>
                <p className={styles.emptyMessage}>暂无公开作品。</p>
                <Link href="/" className={styles.emptyAction}>
                  返回首页
                </Link>
              </>
            )}
          </div>
        ) : (
          <ul className={styles.list} data-testid="works-article-list">
            {props.items.map((work) => {
              const detailHref = `/post/${encodeURIComponent(
                getArticlePath({ id: work.id, pathname: work.path || work.pathname }),
              )}`;
              const dateLabel = formatDateLabel(work.createdAt);
              const summaryText = typeof work.summary === "string" ? work.summary.trim() : "";
              const coverImage = typeof work.coverImage === "string" ? work.coverImage.trim() : "";
              const itemCategories = uniqueTrimmed(
                Array.isArray(work.categories) && work.categories.length
                  ? work.categories
                  : work.category
                    ? [work.category]
                    : [],
              );
              const itemTags = uniqueTrimmed(work.tags).slice(0, 3);
              const hasMeta = Boolean(dateLabel || itemCategories.length > 0 || itemTags.length > 0);

              return (
                <li key={work.id} className={styles.listItem}>
                  <article
                    data-testid={`work-item-${work.id}`}
                    className={`vb-stretched-card ${styles.item}`}
                  >
                    <div className={styles.itemBody}>
                      <h2 className={styles.itemTitle}>
                        {work.top > 0 && <TopPinIcon inline />}
                        <Link
                          href={detailHref}
                          target={getTarget(openInNewWindow)}
                          className={`vb-stretched-link font-vb-heading ${styles.itemLink}`}
                        >
                          {work.title}
                        </Link>
                      </h2>
                      {summaryText && <p className={styles.itemSummary}>{summaryText}</p>}
                      {hasMeta && (
                        <div className={styles.itemMeta}>
                          {dateLabel && (
                            <time dateTime={work.createdAt} className={styles.metaDate}>
                              {dateLabel}
                            </time>
                          )}
                          {itemCategories.map((category) => (
                            <Link
                              key={`cat-${category}`}
                              href={buildWorksFilterHref({ category })}
                              className={styles.metaLink}
                            >
                              {category}
                            </Link>
                          ))}
                          {itemTags.map((tag) => (
                            <Link
                              key={`tag-${tag}`}
                              href={buildWorksFilterHref({ tag })}
                              className={styles.metaTag}
                            >
                              #{tag}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>

                    {coverImage && (
                      <div className={styles.thumb}>
                        <img
                          src={coverImage}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className={styles.thumbImg}
                        />
                      </div>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        )}

        {totalPages > 1 && (
          <nav aria-label="作品分页导航" className={styles.pagination}>
            {currentPage > 1 && (
              <Link
                href={buildWorksFilterHref({
                  page: currentPage - 1,
                  tag: props.activeTag,
                  category: props.activeCategory,
                })}
                className={styles.pageLink}
              >
                上一页
              </Link>
            )}
            <span className={styles.pageInfo}>
              第 {currentPage} / {totalPages} 页
            </span>
            {currentPage < totalPages && (
              <Link
                href={buildWorksFilterHref({
                  page: currentPage + 1,
                  tag: props.activeTag,
                  category: props.activeCategory,
                })}
                className={styles.pageLink}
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
