"use client";

import React, { useMemo, useState } from "react";
import Link from "../components/Link";
import Layout from "../components/Layout";
import { WorkCraftArtwork } from "../components/WorksGallery/WorkCraftArtwork";
import { WorkPlaygroundModal } from "../components/WorksGallery/WorkPlaygroundModal";
import type { AuthorCardProps } from "../components/AuthorCard";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicWorkItem, WorkFacetItem, WorkFacets } from "../api/works";
import styles from "../styles/works-gallery.module.css";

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
  return new Date(time).toISOString().slice(0, 10);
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
    const categories = new Set(
      rawCategories.map((value) => String(value || "").trim()).filter(Boolean),
    );
    categories.forEach((name) => {
      categoryCounts.set(name, (categoryCounts.get(name) || 0) + 1);
    });

    const tags = new Set(
      (Array.isArray(item.tags) ? item.tags : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    );
    tags.forEach((name) => {
      tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
    });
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
  const [selectedWork, setSelectedWork] = useState<PublicWorkItem | null>(null);
  const totalPages = Math.max(
    1,
    Math.ceil((props.total || 0) / Math.max(1, props.pageSize || 18)),
  );
  const currentPage = Math.min(Math.max(1, props.page || 1), totalPages);
  const isFirstPage = !props.page || props.page === 1;
  const hasActiveFilter = Boolean(props.activeTag || props.activeCategory);
  const computedFacets = useMemo(() => aggregateFacets(props.items), [props.items]);
  const facets = props.facets ?? computedFacets;
  const categories = facets.categories || [];
  const visibleTags = useMemo(() => {
    const topTags = (facets.tags || []).slice(0, 10);
    if (props.activeTag && !topTags.some((item) => item.name === props.activeTag)) {
      const activeFacet = (facets.tags || []).find(
        (item) => item.name === props.activeTag,
      ) ?? { name: props.activeTag, count: 0 };
      return [activeFacet, ...topTags].slice(0, 11);
    }
    return topTags;
  }, [facets.tags, props.activeTag]);

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode="ultraWide"
      title="作品"
      sideBar={null}
    >
      <div className={styles.exhibition}>
        <header data-section="works" className={styles.exhibitionHeader}>
          <h1 className={`font-vb-heading ${styles.headerTitle}`}>作品</h1>
          <div className={styles.headerAside}>
            <span className={styles.eyebrow}>CRAFT / INDEX</span>
            <span className={styles.countBadge} data-testid="works-count">
              共 {props.total} 件作品
            </span>
          </div>
          <p className={styles.subtitle}>交互式单页实验与前端原型，支持原地沙箱试玩。</p>
        </header>

        <section
          className={styles.filterToolbar}
          data-testid="works-filter-toolbar"
          aria-label="作品筛选"
        >
          <div className={styles.filterRow}>
            <span className={styles.filterLabel}>分类</span>
            <nav className={styles.segmented} aria-label="按分类筛选">
              <Link
                href={buildWorksFilterHref({ tag: props.activeTag })}
                aria-current={!props.activeCategory ? "page" : undefined}
                className={`${styles.segmentedItem}${!props.activeCategory ? ` ${styles.segmentedItemActive}` : ""}`}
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
                    className={`${styles.segmentedItem}${active ? ` ${styles.segmentedItemActive}` : ""}`}
                  >
                    <span>{category.name}</span>
                    <span className={styles.pillCount}>{category.count}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          {visibleTags.length > 0 && (
            <div className={styles.filterRow}>
              <span className={styles.filterLabel}>标签</span>
              <div className={styles.filterTags} role="group" aria-label="按技术标签筛选">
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
                      className={`${styles.pill}${active ? ` ${styles.pillActive}` : ""}`}
                    >
                      <span>{tag.name}</span>
                      <span className={styles.pillCount}>{tag.count}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>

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

        {props.items.length === 0 ? (
          <div className={styles.emptyState} data-testid="works-empty-state">
            {props.unavailable ? "暂时无法加载作品列表，请稍后重试。" : "暂无可展示的作品。"}
          </div>
        ) : (
          <div
            className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${styles.galleryGrid}`}
            data-testid="works-gallery-grid"
          >
            {props.items.map((work, index) => {
              const segment = work.path || work.pathname || String(work.id);
              const detailHref = `/post/${encodeURIComponent(segment)}`;
              const dateLabel = formatDateLabel(work.createdAt);
              const isHero =
                isFirstPage && !hasActiveFilter && props.items.length >= 2 && index === 0;
              const cardTags = (Array.isArray(work.tags) ? work.tags : [])
                .map((tag) => String(tag || "").trim())
                .filter(Boolean)
                .slice(0, 3);
              const cardClassName = `${styles.workCard} vb-stretched-card${isHero ? ` ${styles.heroCard} sm:col-span-2 md:col-span-2 lg:col-span-2` : ""}`;

              return (
                <article
                  key={work.id}
                  data-testid={`work-card-${work.id}`}
                  data-bento-hero={isHero ? "true" : undefined}
                  className={cardClassName}
                >
                  <div className={isHero ? styles.heroInner : styles.cardInner}>
                    <div className={styles.cardMedia}>
                      {work.coverImage ? (
                        <img
                          src={work.coverImage}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className={styles.coverImage}
                        />
                      ) : (
                        <WorkCraftArtwork work={work} variant={isHero ? "hero" : "card"} />
                      )}
                      <span className={styles.cardArrow} aria-hidden="true">
                        ↗
                      </span>
                    </div>

                    <div className={styles.cardBody}>
                      <h2
                        className={`${styles.cardTitle}${isHero ? ` ${styles.heroTitle}` : ""}`}
                      >
                        <Link
                          href={detailHref}
                          className={`${styles.stretchedLink} vb-stretched-link`}
                        >
                          {work.title}
                        </Link>
                      </h2>
                      {work.summary && (
                        <p
                          className={`${styles.cardSummary}${isHero ? ` ${styles.heroSummary}` : ""}`}
                        >
                          {work.summary}
                        </p>
                      )}
                      {cardTags.length > 0 && (
                        <div className={styles.cardTags}>
                          {cardTags.map((tag) => (
                            <Link
                              key={tag}
                              href={buildWorksFilterHref({ tag })}
                              className={styles.tagLink}
                            >
                              {tag}
                            </Link>
                          ))}
                        </div>
                      )}
                      <div className={styles.cardFooter}>
                        <button
                          type="button"
                          className={styles.cardAction}
                          data-testid={`work-preview-btn-${work.id}`}
                          aria-haspopup="dialog"
                          onClick={() => setSelectedWork(work)}
                        >
                          ▶ 实时试玩
                        </button>
                        {dateLabel && (
                          <time className={styles.cardDate} dateTime={work.createdAt}>
                            {dateLabel}
                          </time>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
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
      </div>

      {selectedWork && (
        <WorkPlaygroundModal
          work={selectedWork}
          items={props.items}
          onClose={() => setSelectedWork(null)}
          onSelectWork={setSelectedWork}
        />
      )}
    </Layout>
  );
}
