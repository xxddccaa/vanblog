'use client';

import React from 'react';
import Layout from '../../components/Layout';
import ReadingProgressBar from '../../components/ReadingProgressBar';
import RichPostCard from '../../components/RichPostCard';
import type { ArticleNavigation } from '../../components/PostCard/bottom';
import type { ArticleFragments } from '../../api/getArticles';
import type { ArticleSeriesNavEntry } from '../../api/series';
import type { NavItem } from '../../components/MarkdownTocBar/dom';
import Toc from '../../components/Toc';
import { Article } from '../../types/article';
import { getArticlePath } from '../../utils/getArticlePath';
import { LayoutProps } from '../../utils/getLayoutProps';
import { hasToc } from '../../utils/hasToc';
import { useEffectiveStyleConfig } from '../../utils/styleContext';
import type { WordCountResult } from '../../utils/wordCount';
import Custom404 from '../../page-modules/404';

export interface PostPagesProps {
  previewNav?: ArticleNavigation;
  layoutProps: LayoutProps;
  article: Article;
  pay: string[];
  payDark: string[];
  author: string;
  showSubMenu: 'true' | 'false';
  initialRenderedHtml: string;
  initialHasToc?: boolean;
  initialTocItems?: NavItem[];
  initialWordStats?: WordCountResult;
  initialShareSummary?: string;
  initialNav?: ArticleNavigation;
  initialFragments?: ArticleFragments;
  initialSeriesNav?: ArticleSeriesNavEntry[];
}

export default function PostPages(props: PostPagesProps) {
  const effectiveStyle = useEffectiveStyleConfig(props.layoutProps.styleConfig);
  if (!props.article) {
    return <Custom404 name="文章" />;
  }

  const content = props.article.content || '';
  const isHtmlArticle = props.article.contentFormat === 'html';
  const articlePath = getArticlePath(props.article);
  const shouldShowToc =
    props.initialHasToc !== undefined
      ? props.initialHasToc
      : props.initialTocItems !== undefined
        ? props.initialTocItems.length > 0
        : hasToc(content);
  const postLayout = effectiveStyle.layout.post;
  const configuredWidthMode = props.layoutProps.articleWidthMode || 'standard';
  // Give single-page HTML works a spacious canvas under the default standard preset
  // without altering normal Markdown reading width or explicit admin overrides.
  const effectiveWidthMode =
    isHtmlArticle && configuredWidthMode === 'standard'
      ? 'ultraWide'
      : configuredWidthMode;

  return (
    <Layout
      preview={!!props.previewNav}
      option={props.layoutProps}
      title={props.article.title}
      sideBar={
        postLayout !== 'focus' && !isHtmlArticle ? (
          shouldShowToc ? (
            <Toc
              key={articlePath}
              content={content}
              items={props.initialTocItems}
              showSubMenu={props.showSubMenu}
            />
          ) : (
            <div aria-hidden="true" data-testid="toc-sidebar-placeholder" className="w-full" />
          )
        ) : null
      }
      contentWidthMode={effectiveWidthMode}
    >
      <ReadingProgressBar />
      <RichPostCard
        key={articlePath}
        previewNav={props.previewNav}
        initialNav={props.initialNav}
        initialFragments={props.initialFragments}
        initialSeriesNav={props.initialSeriesNav}
        showEditButton={props.layoutProps.showEditButton === 'true'}
        showExpirationReminder={props.layoutProps.showExpirationReminder == 'true'}
        copyrightAggreement={props.layoutProps.copyrightAggreement}
        openArticleLinksInNewWindow={props.layoutProps.openArticleLinksInNewWindow == 'true'}
        customCopyRight={props.article.copyright || null}
        top={props.article.top || 0}
        id={getArticlePath(props.article)}
        articleId={props.article.id}
        title={props.article.title}
        updatedAt={new Date(props.article.updatedAt)}
        createdAt={new Date(props.article.createdAt)}
        catelog={props.article.category}
        categories={props.article.categories}
        initialContent={content}
        contentFormat={props.article.contentFormat}
        summary={props.article.summary}
        initialRenderedHtml={props.initialRenderedHtml}
        initialHasToc={props.initialHasToc}
        initialTocItems={props.initialTocItems}
        initialWordStats={props.initialWordStats}
        initialShareSummary={props.initialShareSummary}
        type="article"
        pay={props.pay}
        payDark={props.payDark}
        private={props.article.private}
        privateSite={props.layoutProps.privateSite === 'true'}
        publicDiscoverable={props.article.publicDiscoverable}
        siteName={props.layoutProps.siteName}
        baseUrl={props.layoutProps.baseUrl}
        author={props.author}
        tags={props.article.tags}
        enableComment={props.layoutProps.enableComment}
        hideDonate={props.layoutProps.showDonateButton == 'false'}
        hideCopyRight={props.layoutProps.showCopyRight == 'false'}
        codeMaxLines={props.layoutProps.codeMaxLines}
      />
    </Layout>
  );
}
