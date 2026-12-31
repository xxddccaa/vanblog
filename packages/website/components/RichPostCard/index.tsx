'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import dayjs from 'dayjs';
import toast from 'react-hot-toast';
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
import type { NavItem } from '../MarkdownTocBar/dom';
import { hasToc } from '../../utils/hasToc';
import RenderedMarkdown from '../RenderedMarkdown';
import SeriesNavBar from '../SeriesNavBar';
import ArticleReactions from '../ArticleReactions';
import { buildPostCommentTarget } from '../../api/comments';
import { stripMarkdownToPlainText } from '../../utils/seoMetadata';
import type { WordCountResult } from '../../utils/wordCount';

const MarkdownClient = dynamic(() => import('../Markdown'), {
  ssr: false,
});

const HtmlArticleViewer = dynamic(() => import('../HtmlArticleViewer'), {
  ssr: false,
});

const SharePosterModal = dynamic(() => import('../SharePosterModal'), {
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
  initialHasToc?: boolean;
  initialTocItems?: NavItem[];
  initialWordStats?: WordCountResult;
  initialShareSummary?: string;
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
  privateSite?: boolean;
  summary?: string;
  siteName?: string;
  baseUrl?: string;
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
  const [sharePosterOpen, setSharePosterOpen] = useState(false);
  const [copyingMarkdown, setCopyingMarkdown] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setContent(props.initialContent || '');
    setActiveFormat(props.contentFormat === 'html' ? 'html' : 'markdown');
    setLock(props.private);
    setUsedClientFallback(false);
    setSharePosterOpen(false);
    setCopyingMarkdown(false);
    setCopiedMarkdown(false);
  }, [props.contentFormat, props.initialContent, props.initialRenderedHtml, props.private]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const isHtmlArticle = activeFormat === 'html';
  const showCopyMarkdown =
    props.type === 'article' &&
    !lock &&
    !isHtmlArticle &&
    !props.previewNav &&
    props.publicDiscoverable !== false;

  const handleCopyMarkdown = useCallback(async () => {
    if (copyingMarkdown) {
      return;
    }
    setCopyingMarkdown(true);
    try {
      const response = await fetch(
        `/api/public/article/${encodeURIComponent(String(props.id))}/markdown`,
      );
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const markdownText = await response.text();
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdownText);
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = markdownText;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setCopiedMarkdown(true);
      toast.success('已复制 Markdown 源码');
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        setCopiedMarkdown(false);
        copiedTimerRef.current = null;
      }, 2000);
    } catch {
      toast.error('复制 Markdown 失败');
    } finally {
      setCopyingMarkdown(false);
    }
  }, [copyingMarkdown, props.id]);
  const showSharePoster =
    props.type === 'article' &&
    !lock &&
    !props.previewNav &&
    props.publicDiscoverable !== false &&
    !props.privateSite;
  const shareSummary = useMemo(() => {
    if (!usedClientFallback && props.initialShareSummary !== undefined) {
      return props.initialShareSummary;
    }
    const explicit = String(props.summary || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 140);
    if (explicit) {
      return explicit;
    }
    return isHtmlArticle ? '' : stripMarkdownToPlainText(content, 140);
  }, [content, isHtmlArticle, props.initialShareSummary, props.summary, usedClientFallback]);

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
    return props.type === 'about' && Boolean(props.showDonateInAbout);
  }, [lock, props.hideDonate, props.pay, props.showDonateInAbout, props.type]);

  const usePrecomputedToc = !usedClientFallback && props.initialTocItems !== undefined;

  const showToc = useMemo(() => {
    if (props.type !== 'article' || lock || isHtmlArticle) {
      return false;
    }
    if (!usedClientFallback && props.initialHasToc !== undefined) {
      return props.initialHasToc;
    }
    if (usePrecomputedToc) {
      return (props.initialTocItems?.length ?? 0) > 0;
    }
    return hasToc(content);
  }, [
    content,
    isHtmlArticle,
    lock,
    props.initialHasToc,
    props.initialTocItems,
    props.type,
    usePrecomputedToc,
    usedClientFallback,
  ]);

  const shouldUseClientMarkdown =
    usedClientFallback || !props.initialRenderedHtml || content !== props.initialContent;

  const titleActions =
    showCopyMarkdown || showSharePoster ? (
      <div className="inline-flex items-center gap-1">
        {showCopyMarkdown && (
          <button
            type="button"
            data-testid="copy-markdown-btn"
            aria-label={copiedMarkdown ? '已复制 Markdown' : '复制 Markdown'}
            title={copiedMarkdown ? '已复制 Markdown' : '复制 Markdown'}
            disabled={copyingMarkdown}
            onClick={() => void handleCopyMarkdown()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-vb-ink-muted transition-colors hover:bg-vb-surface-muted hover:text-vb-accent disabled:opacity-50"
          >
            {copiedMarkdown ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </button>
        )}
        {showSharePoster && (
          <button
            type="button"
            data-testid="open-share-poster-btn"
            aria-label="分享"
            title="分享"
            onClick={() => setSharePosterOpen(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-vb-ink-muted transition-colors hover:bg-vb-surface-muted hover:text-vb-accent"
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
          </button>
        )}
      </div>
    ) : null;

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
          actions={titleActions}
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
          initialWordStats={
            !usedClientFallback && !lock && !isHtmlArticle ? props.initialWordStats : undefined
          }
          showDynamicFragments={!props.previewNav}
        />}

        <ArticleBody
          tags={props.type === 'article' ? props.tags : undefined}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          compactTop={props.type === 'about'}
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
              {showToc && (
                <TocMobile
                  content={resolvedContent}
                  items={usePrecomputedToc ? props.initialTocItems : undefined}
                />
              )}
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
        {showSharePoster && sharePosterOpen && (
          <SharePosterModal
            open={sharePosterOpen}
            onClose={() => setSharePosterOpen(false)}
            title={props.title}
            summary={shareSummary}
            category={props.catelog}
            tags={props.tags}
            author={props.author}
            dateLabel={dayjs(props.createdAt).format('YYYY-MM-DD')}
            siteName={props.siteName || 'VanBlog'}
            baseUrl={props.baseUrl}
            articlePath={props.id}
            articleId={props.articleId}
            isHtmlWork={isHtmlArticle}
          />
        )}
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
            enableComment={props.private ? 'false' : props.enableComment}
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
