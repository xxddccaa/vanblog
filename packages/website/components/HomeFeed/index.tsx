'use client';

import React from 'react';
import Link from '../Link';
import Head from 'next/head';
import AuthorCard, { AuthorCardProps } from '../AuthorCard';
import Layout from '../Layout';
import OverviewPostCard from '../OverviewPostCard';
import { getTarget } from '../Link/tools';
import { Article } from '../../types/article';
import { getArticlePath } from '../../utils/getArticlePath';
import { LayoutProps } from '../../utils/getLayoutProps';
import { getArticlesKeyWord } from '../../utils/keywords';
import { useEffectiveStyleConfig } from '../../utils/styleContext';
import type { SiteStatsData } from '../../api/getSiteStats';

export interface HomeFeedProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  currPage: number;
  totalPosts: number;
  articles: (Article & { summaryHtml: string })[];
  preview?: boolean;
  previewStats?: SiteStatsData;
}

export default function HomeFeed(props: HomeFeedProps) {
  const [liveCount, setLiveCount] = React.useState<number>();
  const totalPosts = props.previewStats?.postNum ?? liveCount ?? props.totalPosts;
  const effectiveStyle = useEffectiveStyleConfig(props.layoutProps.styleConfig);
  const homeLayout = effectiveStyle.layout.home;
  const sideBar =
    homeLayout === 'classic-sidebar' ? (
      <AuthorCard
        option={props.authorCardProps}
        staticStats={props.previewStats}
        onPostCount={setLiveCount}
      />
    ) : null;

  const listClassName =
    homeLayout === 'magazine-grid'
      ? 'grid grid-cols-1 md:grid-cols-2'
      : 'flex flex-col';

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title={props.layoutProps.siteName}
      sideBar={sideBar}
      preview={props.preview}
    >
      <Head>
        <meta
          name="keywords"
          content={getArticlesKeyWord(props.articles).join(',')}
        ></meta>
      </Head>
      <div className={homeLayout === 'minimal-list' ? 'mx-auto max-w-3xl' : undefined}>
        <header className="mb-4 flex items-baseline justify-between gap-4 border-b border-vb-border pb-2 md:mb-6">
          <h1 className="font-vb-heading text-sm font-semibold uppercase tracking-[0.2em] text-vb-ink-secondary">
            最新文章
          </h1>
          {totalPosts > 0 ? (
            <span className="shrink-0 text-xs tabular-nums text-vb-ink-muted">
              共 {totalPosts} 篇
            </span>
          ) : null}
        </header>
        <div
          className={listClassName}
          data-vb-home-feed={homeLayout}
          style={{ gap: 'var(--vb-space-section, 1.25rem)' }}
        >
        {props.articles.map((article, index) => {
          const cardVariant =
            homeLayout === 'minimal-list'
              ? 'compact'
              : homeLayout === 'magazine-grid' && index === 0
                ? 'featured'
                : 'default';
          const card = (
            <OverviewPostCard
              showEditButton={props.layoutProps.showEditButton === 'true'}
              showExpirationReminder={
                props.layoutProps.showExpirationReminder == 'true'
              }
              openArticleLinksInNewWindow={
                props.layoutProps.openArticleLinksInNewWindow == 'true'
              }
              private={article.private}
              top={article.top || 0}
              id={getArticlePath(article)}
              key={article.id}
              title={article.title}
              updatedAt={new Date(article.updatedAt)}
              createdAt={new Date(article.createdAt)}
              catelog={article.category}
              categories={article.categories}
              content={article.content || ''}
              summaryHtml={article.summaryHtml}
              enableComment={props.layoutProps.enableComment}
              codeMaxLines={props.layoutProps.codeMaxLines}
              variant={cardVariant}
            />
          );
          if (homeLayout === 'magazine-grid') {
            return (
              <div
                key={article.id}
                className={index === 0 ? 'md:col-span-2' : undefined}
              >
                {card}
              </div>
            );
          }
          return card;
        })}
        </div>
        <div className="mt-8 flex flex-col items-start gap-2 border-t border-vb-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-vb-ink-muted">
            首页只保留最新文章，历史内容已迁移到稳定归档页。
          </div>
          <Link
            href="/archive"
            target={getTarget(
              props.layoutProps.openArticleLinksInNewWindow == 'true',
            )}
            className="inline-flex shrink-0 items-center text-sm font-medium text-vb-accent transition hover:text-vb-accent-hover"
          >
            查看全部归档 →
          </Link>
        </div>
      </div>
    </Layout>
  );
}
