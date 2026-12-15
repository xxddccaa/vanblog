'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import dayjs from 'dayjs';
import ArticleBody from '../PostCard/ArticleBody';
import AlertCard from '../AlertCard';
import CopyRight from '../CopyRight';
import Reward from '../Reward';
import TopPinIcon from '../TopPinIcon';
import UnLockCard from '../UnLockCard';
import Comments from '../Comments';
import { PostBottom, type ArticleNavigation } from '../PostCard/bottom';
import PostFragments from '../PostCard/fragments';
import { SubTitle, Title } from '../PostCard/title';
import TocMobile from '../TocMobile';
import { hasToc } from '../../utils/hasToc';
import RenderedMarkdown from '../RenderedMarkdown';
import SeriesNavBar from '../SeriesNavBar';
import ArticleReactions from '../ArticleReactions';
import { buildPostCommentTarget } from '../../api/comments';

const MarkdownClient = dynamic(() => import('../Markdown'), {
  ssr: false,
});

const HtmlArticleViewer = dynamic(() => import('../HtmlArticleViewer'), {
  ssr: false,
});

export default function RichPostCard(props: {
  previewNav?: ArticleNavigation;
  /** Article pathname or id, used for links and fragments. */
  id: number | string;
  /** Numeric article id; comment threads are always keyed by it. */
  articleId?: number;
  title: string;
  updatedAt: Date;
  createdAt: Date;
  catelog: string;
  categories?: string[];
  initialContent: string;
  contentFormat?: 'markdown' | 'html';
  initialRenderedHtml: string;
  type: 'article' | 'about';
  pay?: string[];
  payDark?: string[];
  author?: string;
  tags?: string[];
  enableComment: 'true' | 'false';
  top: number;
  private: boolean;
  showDonateInAbout?: boolean;
  hideDonate?: boolean;
  hideCopyRight?: boolean;
  openArticleLinksInNewWindow: boolean;
  publicDiscoverable?: boolean;
  copyrightAggreement: string;
  customCopyRight: string | null;
  showExpirationReminder: boolean;
  showEditButton: boolean;
  codeMaxLines?: number;
}) {
  const [lock, setLock] = useState(props.private);
  const [content, setContent] = useState(props.initialContent || '');
  const [activeFormat, setActiveFormat] = useState<'markdown' | 'html'>(
    props.contentFormat === 'html' ? 'html' : 'markdown',
  );
  const [usedClientFallback, setUsedClientFallback] = useState(false);

  useEffect(() => {
    setContent(props.initialContent || '');
    setActiveFormat(props.contentFormat === 'html' ? 'html' : 'markdown');
    setLock(props.private);
    setUsedClientFallback(false);
  }, [props.contentFormat, props.initialContent, props.private]);

  const isHtmlArticle = activeFormat === 'html';

  const resolvedContent = useMemo(
    () => (isHtmlArticle ? content : content.replace('<!-- more -->', '')),
    [content, isHtmlArticle],
  );

  const showDonate = useMemo(() => {
    if (lock || props.hideDonate || !props.pay || props.pay.length <= 0) {
      return false;
    }
    if (props.type === 'article') {
      return true;
    }
    return props.type === 'about' && props.showDonateInAbout;
  }, [lock, props.hideDonate, props.pay, props.showDonateInAbout, props.type]);

  const showToc = useMemo(() => {
    if (props.type !== 'article' || lock || isHtmlArticle) {
      return false;
    }
    return hasToc(content);
  }, [content, isHtmlArticle, lock, props.type]);

  const shouldUseClientMarkdown =
    usedClientFallback || !props.initialRenderedHtml || content !== props.initialContent;

  return (
    <div className="post-card-wrapper">
      <div
        style={{ position: 'relative' }}
        id="post-card"
        data-vb-pinned={props.top !== 0 ? 'true' : undefined}
        className="overflow-hidden post-card vb-surface-card card-shadow"
      >
        {props.top !== 0 && <TopPinIcon />}
        <Title
          type={props.type}
          id={props.id}
          title={props.title}
          aboutMeta={
            props.type === 'about'
              ? [
                  props.author,
                  props.updatedAt && dayjs(props.updatedAt).isValid()
                    ? `更新于 ${dayjs(props.updatedAt).format('YYYY-MM-DD')}`
                    : null,
                ].filter(Boolean).join(' · ')
              : undefined
          }
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          showEditButton={props.showEditButton}
        />

        {props.type !== 'about' && <SubTitle
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          type={props.type}
          id={props.id}
          updatedAt={props.updatedAt}
          createdAt={props.createdAt}
          catelog={props.catelog}
          categories={props.categories}
          enableComment={props.enableComment}
          wordCountContent={lock || isHtmlArticle ? undefined : resolvedContent}
          showDynamicFragments={!props.previewNav}
        />}

        <ArticleBody
          tags={props.type === 'article' ? props.tags : undefined}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
        >
          {props.type === 'article' && (
            <AlertCard
              showExpirationReminder={props.showExpirationReminder}
              updatedAt={props.updatedAt}
              createdAt={props.createdAt}
            />
          )}
          {lock ? (
            <UnLockCard
              setLock={setLock}
              onUnlock={(article) => {
                if (article?.contentFormat === 'html' || article?.contentFormat === 'markdown') {
                  setActiveFormat(article.contentFormat);
                }
              }}
              setContent={(nextContent) => {
                setUsedClientFallback(true);
                setContent(nextContent);
              }}
              id={props.id}
            />
          ) : isHtmlArticle ? (
            <HtmlArticleViewer html={content} title={props.title} />
          ) : (
            <>
              {showToc && <TocMobile content={resolvedContent} />}
              {shouldUseClientMarkdown ? (
                <MarkdownClient content={resolvedContent} codeMaxLines={props.codeMaxLines} />
              ) : (
                <RenderedMarkdown
                  html={props.initialRenderedHtml}
                  content={resolvedContent}
                  codeMaxLines={props.codeMaxLines}
                />
              )}
            </>
          )}
        </ArticleBody>

        {showDonate && props.pay && (
          <Reward
            aliPay={(props.pay as any)[0]}
            weChatPay={(props.pay as any)[1]}
            aliPayDark={(props.payDark || ['', ''])[0]}
            weChatPayDark={(props.payDark || ['', ''])[1]}
            author={props.author as any}
            id={props.id}
          />
        )}
        {props.type === 'article' && !lock && !props.hideCopyRight && (
          <CopyRight
            customCopyRight={props.customCopyRight}
            author={props.author as any}
            id={props.id}
            showDonate={showDonate}
            copyrightAggreement={props.copyrightAggreement}
          />
        )}

        <PostBottom
          staticNav={props.previewNav}
          id={props.id}
          type={props.type}
          lock={lock}
          tags={props.tags}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
        />
        {props.type === 'article' &&
          !lock &&
          !props.previewNav &&
          Boolean(props.articleId) &&
          props.publicDiscoverable !== false && (
            <ArticleReactions articleId={props.articleId!} />
          )}
        {props.type === 'article' && !lock && !props.previewNav && Boolean(props.articleId) && (
          <SeriesNavBar
            articleId={props.articleId!}
            openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          />
        )}
        {props.type === 'article' && !lock && !props.previewNav && (
          <PostFragments
            id={props.id}
            openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          />
        )}
        <div
          style={{
            height: props.type === 'about' && !showDonate ? '16px' : '0',
          }}
        />
      </div>
      {!props.previewNav && <Comments
        // Password-protected articles never accept comments (the server answers 404).
        enable={props.type === 'article' && props.private ? 'false' : props.enableComment}
        target={props.type === 'about' ? 'page:about' : buildPostCommentTarget(props.articleId ?? props.id)}
      />}
    </div>
  );
}
