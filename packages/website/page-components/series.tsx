"use client";

import React from "react";
import Link from "../components/Link";
import AuthorCard, { type AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import SectionHeading from "../components/SectionHeading";
import type { LayoutProps } from "../utils/getLayoutProps";
import type { PublicSeriesSummary } from "../api/series";
import styles from "../styles/directory.module.css";

export interface SeriesListPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  items: PublicSeriesSummary[];
  unavailable?: boolean;
}

export default function SeriesListPage(props: SeriesListPageProps) {
  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="专栏"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <SectionHeading
          kind="series"
          title="专栏"
          meta={`共 ${props.items.length} 个已发布专栏`}
          visuallyHidden
        />

        {props.items.length === 0 ? (
          <div className="py-12 text-center text-sm text-vb-ink-muted" data-testid="series-empty-state">
            {props.unavailable ? "暂时无法加载专栏列表，请稍后重试。" : "暂无已发布的专栏。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="series-list-grid">
            {props.items.map((series) => (
              <Link
                key={series.id}
                href={`/series/${encodeURIComponent(series.slug)}`}
                data-testid={`series-card-${series.slug}`}
                className="group flex flex-col overflow-hidden rounded-xl border border-vb-border bg-vb-surface transition-all hover:border-vb-accent hover:shadow-md"
              >
                {series.coverImage && (
                  <div className="aspect-[16/9] w-full overflow-hidden bg-vb-surface-muted">
                    <img
                      src={series.coverImage}
                      alt={series.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </div>
                )}
                <div className="flex-1 p-4">
                  <h2 className="text-[15px] font-semibold text-vb-ink transition-colors group-hover:text-vb-accent line-clamp-2">
                    {series.title}
                  </h2>
                  {series.description && (
                    <p className="mt-2 text-[13px] leading-relaxed text-vb-ink-secondary line-clamp-3">
                      {series.description}
                    </p>
                  )}
                </div>
                <div className="flex items-center border-t border-vb-border px-4 py-3 text-xs leading-none text-vb-ink-muted">
                  <span className="tabular-nums">共 {series.publishedCount} 篇章节</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </Layout>
  );
}
