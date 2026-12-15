"use client";

import React from "react";
import dayjs from "dayjs";
import Link from "../components/Link";
import { getTarget } from "../components/Link/tools";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
import type { LayoutProps } from "../utils/getLayoutProps";
import { getArticlePath } from "../utils/getArticlePath";
import type { PublicSeriesChapterItem, PublicSeriesSummary } from "../api/series";
import styles from "../styles/directory.module.css";

export interface SeriesDetailPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  series: PublicSeriesSummary;
  items: PublicSeriesChapterItem[];
  total: number;
  page: number;
  pageSize: number;
}

export default function SeriesDetailPage(props: SeriesDetailPageProps) {
  const { series, items, total, page, pageSize } = props;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const linkTarget = getTarget(props.layoutProps.openArticleLinksInNewWindow === "true");

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title={series.title}
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <Link href="/series" className={styles.back}>
          ← 返回全部专栏
        </Link>

        <SectionHeading
          kind="series"
          title={series.title}
          meta={`共 ${series.publishedCount} 篇公开章节`}
        />

        {series.description && (
          <p className="mb-6 text-sm leading-relaxed text-vb-ink-secondary" data-testid="series-detail-desc">
            {series.description}
          </p>
        )}

        <ol
          className="m-0 list-none divide-y divide-vb-border border-t border-vb-border p-0"
          style={{ listStyle: "none" }}
          data-testid="series-chapters-list"
        >
          {items.map((item) => {
            const tags = item.tags || [];
            const hasMeta = item.contentFormat === "html" || tags.length > 0;
            return (
              <li key={item.id}>
                <Link
                  href={`/post/${getArticlePath(item)}`}
                  target={linkTarget}
                  title={item.title}
                  data-testid={`series-chapter-link-${item.position}`}
                  className="group flex flex-nowrap items-center justify-between gap-3 py-3 transition-colors hover:bg-vb-surface-muted/40"
                >
                  <div className={styles.postMain}>
                    <span className={`${styles.articleTitle} transition-colors group-hover:text-vb-accent`}>
                      {item.title}
                    </span>
                    {hasMeta && (
                      <div className={styles.postMeta}>
                        {item.contentFormat === "html" && (
                          <span className="shrink-0 whitespace-nowrap rounded border border-vb-border px-1.5 py-0.5 text-xs text-vb-ink-muted">
                            HTML 作品
                          </span>
                        )}
                        {tags.map((tag) => (
                          <span className={styles.postTag} key={`tag-${tag}`}>
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <time className={styles.postDate} dateTime={item.createdAt}>
                    {dayjs(item.createdAt).isValid()
                      ? dayjs(item.createdAt).format("YYYY-MM-DD")
                      : ""}
                  </time>
                </Link>
              </li>
            );
          })}
        </ol>

        {totalPages > 1 && (
          <div className="mt-6 flex items-center justify-between border-t border-vb-border pt-4 text-sm text-vb-ink-secondary">
            {page > 1 ? (
              <Link
                href={`/series/${encodeURIComponent(series.slug)}?page=${page - 1}`}
                className="rounded border border-vb-border px-3 py-1 hover:border-vb-accent hover:text-vb-accent"
              >
                上一页
              </Link>
            ) : (
              <span className="opacity-40">上一页</span>
            )}
            <span className="tabular-nums">
              第 {page} / {totalPages} 页
            </span>
            {page < totalPages ? (
              <Link
                href={`/series/${encodeURIComponent(series.slug)}?page=${page + 1}`}
                className="rounded border border-vb-border px-3 py-1 hover:border-vb-accent hover:text-vb-accent"
              >
                下一页
              </Link>
            ) : (
              <span className="opacity-40">下一页</span>
            )}
          </div>
        )}
      </section>
    </Layout>
  );
}
