"use client";

import React, { useMemo } from "react";
import Link from "../components/Link";
import Layout from "../components/Layout";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import SectionHeading from "../components/SectionHeading";
import { getTarget } from "../components/Link/tools";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicWorkItem, WorkFacetItem, WorkFacets } from "../api/works";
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

function aggregateFacets(items: PublicWorkItem[]): WorkFacets {
  const categoryCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();

  for (const item of items) {
    const rawCategories =
      Array.isArray(item.categories) && item.categories.length
        ? item.categories
        : item.category
          ? [item.category]
          : [];
    for (const name of uniqueTrimmed(rawCategories)) {
      categoryCounts.set(name, (categoryCounts.get(name) || 0) + 1);
    }
    for (const name of uniqueTrimmed(item.tags)) {
      tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
    }
  }

  const sortFacets = (counts: Map<string, number>): WorkFacetItem[] =>
    Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort(
        (left, right) =>
          right.count - left.count ||
          (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      );

  return {
    categories: sortFacets(categoryCounts),
    tags: sortFacets(tagCounts),
  };
}

export default function WorksPage(props: WorksPageProps) {
  const totalPages = Math.max(
    1,
    Math.ceil((props.total || 0) / Math.max(1, props.pageSize || 18)),
  );
  const currentPage = Math.min(Math.max(1, props.page || 1), totalPages);
  const hasActiveFilter = Boolean(props.activeTag || props.activeCategory);
  const openInNewWindow = props.layoutProps.openArticleLinksInNewWindow === "true";

  const computedFacets = useMemo(() => aggregateFacets(props.items), [props.items]);
  const facets = props.facets ?? computedFacets;
  const categories = facets.categories || [];
  const visibleTags = useMemo(() => {
    const topTags = (facets.tags || []).slice(0, 8);
    if (props.activeTag && !topTags.some((item) => item.name === props.activeTag)) {
      const activeFacet = (facets.tags || []).find(
        (item) => item.name === props.activeTag,
      ) ?? { name: props.activeTag, count: 0 };
      return [...topTags, activeFacet];
    }
    return topTags;
  }, [facets.tags, props.activeTag]);

  const showCategoryRow = categories.length > 1 || Boolean(props.activeCategory);
  const showFilterToolbar = categories.length > 1 || visibleTags.length > 0 || hasActiveFilter;

  const metaParts = [`共 ${props.total} 篇`];
  if (props.activeCategory) {
    metaParts.push(`分类 ${props.activeCategory}`);
  }
  if (props.activeTag) {
    metaParts.push(`#${props.activeTag}`);
  }
  const headingMeta = metaParts.join(" · ");

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="作品"
      sideBar={props.authorCardProps ? <AuthorCard option={props.authorCardProps} /> : null}
    >
      <section className={`vb-surface-card card-shadow ${styles.worksSection}`}>
        <SectionHeading kind="works" title="作品" meta={headingMeta} />

        {showFilterToolbar && (
          <section
            className={styles.filterToolbar}
            data-testid="works-filter-toolbar"
            aria-label="作品筛选"
          >
            {showCategoryRow && (
              <nav className={styles.categoryNav} aria-label="按分类筛选">
                <Link
                  href={buildWorksFilterHref({ tag: props.activeTag })}
                  aria-current={!props.activeCategory ? "page" : undefined}
                  className={`${styles.categoryTab}${!props.activeCategory ? ` ${styles.categoryTabActive}` : ""}`}
                >
                  <span>全部</span>
                </Link>
                {categories.map((category) => {
                  const active = props.activeCategory === category.name;
                  const href = active
                    ? buildWorksFilterHref({ tag: props.activeTag })
                    : buildWorksFilterHref({ category: category.name, tag: props.activeTag });
                  return (
                    <Link
                      key={category.name}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`${styles.categoryTab}${active ? ` ${styles.categoryTabActive}` : ""}`}
                    >
                      <span className={styles.filterLabel}>{category.name}</span>
                      <span className={styles.filterCount}>{category.count}</span>
                    </Link>
                  );
                })}
              </nav>
            )}

            {visibleTags.length > 0 && (
              <div className={styles.tagGroup} role="group" aria-label="按标签筛选">
                {visibleTags.map((tag) => {
                  const active = props.activeTag === tag.name;
                  const href = active
                    ? buildWorksFilterHref({ category: props.activeCategory })
                    : buildWorksFilterHref({ tag: tag.name, category: props.activeCategory });
                  return (
                    <Link
                      key={tag.name}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`${styles.tagChip}${active ? ` ${styles.tagChipActive}` : ""}`}
                    >
                      <span className={styles.filterLabel}>#{tag.name}</span>
                      <span className={styles.filterCount}>{tag.count}</span>
                    </Link>
                  );
                })}
              </div>
            )}

            {hasActiveFilter && (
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
            )}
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
              const segment = work.path || work.pathname || String(work.id);
              const detailHref = `/post/${encodeURIComponent(segment)}`;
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
                        {work.top > 0 && <span className={styles.pinBadge}>置顶</span>}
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
                          {itemCategories.map((category, index) => (
                            <React.Fragment key={`cat-${category}`}>
                              {(dateLabel || index > 0) && (
                                <span className={styles.metaSep} aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <Link
                                href={buildWorksFilterHref({ category })}
                                className={styles.metaLink}
                              >
                                {category}
                              </Link>
                            </React.Fragment>
                          ))}
                          {itemTags.map((tag, index) => (
                            <React.Fragment key={`tag-${tag}`}>
                              {(dateLabel || itemCategories.length > 0 || index > 0) && (
                                <span className={styles.metaSep} aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <Link
                                href={buildWorksFilterHref({ tag })}
                                className={styles.metaTag}
                              >
                                #{tag}
                              </Link>
                            </React.Fragment>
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
