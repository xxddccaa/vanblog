import React from 'react';
import dayjs from 'dayjs';
import Link from 'next/link';
import { encodeQuerystring } from '../../utils/encode';
import { getTarget } from '../Link/tools';
import TopPinIcon from '../TopPinIcon';
import RenderedMarkdown from '../RenderedMarkdown';
import { renderMarkdownToHtml } from '../../utils/renderMarkdown';

export type OverviewPostCardVariant = 'default' | 'compact' | 'featured';

export default function OverviewPostCard(props: {
  id: number | string;
  title: string;
  updatedAt: Date;
  createdAt: Date;
  catelog: string;
  categories?: string[];
  content: string;
  private: boolean;
  top: number;
  enableComment: 'true' | 'false';
  openArticleLinksInNewWindow: boolean;
  showEditButton: boolean;
  showExpirationReminder: boolean;
  codeMaxLines?: number;
  variant?: OverviewPostCardVariant;
}) {
  const variant: OverviewPostCardVariant = props.variant || 'default';
  const summary = props.private ? '' : (props.content || '').trim();
  const renderedSummary = summary ? renderMarkdownToHtml(summary, props.codeMaxLines) : '';
  const categories =
    Array.isArray(props.categories) && props.categories.length
      ? props.categories
      : props.catelog
        ? [props.catelog]
        : [];

  if (variant === 'compact') {
    return (
      <article className="post-card-wrapper">
        <div
          id="post-card"
          style={{ position: 'relative' }}
          className="overflow-hidden post-card vb-surface-card card-shadow px-4 py-4 md:px-6 md:py-5 transition-colors hover:border-vb-border-strong"
        >
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-baseline sm:justify-between">
            <h2 className="post-card-title min-w-0 flex-1 text-left flex items-baseline gap-2">
              {props.top !== 0 ? (
                <span className="inline-flex shrink-0 items-center rounded-vb-pill bg-vb-accent-soft px-2 py-0.5 text-[11px] font-medium text-vb-accent">
                  置顶
                </span>
              ) : null}
              <Link
                href={`/post/${props.id}`}
                target={getTarget(props.openArticleLinksInNewWindow)}
                title={props.title}
                className="font-vb-heading text-lg font-semibold leading-snug text-vb-ink transition-colors hover:text-vb-accent break-words"
              >
                {props.title}
              </Link>
            </h2>
            <div className="post-card-sub-title flex shrink-0 flex-wrap items-center gap-x-2 text-xs text-vb-ink-muted">
              <span className="tabular-nums">{dayjs(props.createdAt).format('YYYY-MM-DD')}</span>
              {categories.map((category) => (
                <Link
                  key={`category-${category}`}
                  href={`/category/${encodeQuerystring(category)}`}
                  target={getTarget(props.openArticleLinksInNewWindow)}
                  className="text-vb-accent transition-colors hover:text-vb-accent-hover"
                >
                  #{category}
                </Link>
              ))}
            </div>
          </div>

          <div className="mt-2.5 text-sm text-vb-ink-secondary">
            {props.private ? (
              <p className="leading-7 whitespace-pre-line break-words text-vb-ink-muted">
                该文章已加密，点击「阅读全文」并输入密码后方可查看。
              </p>
            ) : summary ? (
              <RenderedMarkdown
                html={renderedSummary}
                content={summary}
                codeMaxLines={props.codeMaxLines}
                embedded
              />
            ) : null}
          </div>

          <div className="mt-3 flex justify-end">
            <Link
              href={`/post/${props.id}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
              className="inline-flex items-center text-xs font-medium text-vb-accent transition-colors hover:text-vb-accent-hover"
            >
              阅读全文 →
            </Link>
          </div>
        </div>
      </article>
    );
  }

  const isFeatured = variant === 'featured';

  return (
    <article className="post-card-wrapper h-full">
      <div
        style={{ position: 'relative' }}
        id="post-card"
        className={`overflow-hidden post-card vb-surface-card card-shadow h-full flex flex-col justify-between py-4 px-2 sm:px-4 md:py-6 md:px-6 ${
          isFeatured ? 'border-vb-border-strong' : ''
        }`}
      >
        {!isFeatured && props.top !== 0 ? <TopPinIcon /> : null}
        <div>
          {isFeatured ? (
            <div className="mb-2 flex justify-center">
              <span className="inline-flex items-center rounded-vb-pill bg-vb-accent-soft px-2.5 py-0.5 text-xs font-medium text-vb-accent">
                {props.top !== 0 ? '置顶聚焦' : '最新聚焦'}
              </span>
            </div>
          ) : null}

          <div className="flex justify-center post-card-title">
            <Link
              href={`/post/${props.id}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
              style={{ width: '90%' }}
              title={props.title}
            >
              <div
                className={`ua ua-link mt-2 mb-2 block cursor-pointer text-center font-vb-heading font-semibold leading-snug tracking-tight whitespace-normal break-words text-vb-ink ${
                  !isFeatured && props.top !== 0 ? 'px-8 sm:px-10' : 'px-5'
                } ${
                  isFeatured ? 'text-2xl md:text-[26px]' : 'text-xl md:text-[22px]'
                }`}
              >
                {props.title}
              </div>
            </Link>
          </div>

          <div className="post-card-sub-title text-center text-xs text-vb-ink-muted flex flex-wrap items-center justify-center gap-x-2 gap-y-1 md:text-sm">
            <span className="inline-flex items-center px-2 tabular-nums">
              {dayjs(props.createdAt).format('YYYY-MM-DD')}
            </span>
            {categories.length ? (
              <span className="inline-flex items-center px-2">
                <span className="inline-flex flex-wrap justify-center gap-x-2 gap-y-1">
                  {categories.map((category) => (
                    <Link
                      key={`category-${category}`}
                      href={`/category/${encodeQuerystring(category)}`}
                      target={getTarget(props.openArticleLinksInNewWindow)}
                      className="cursor-pointer text-vb-accent transition hover:text-vb-accent-hover hover:font-medium"
                    >
                      {category}
                    </Link>
                  ))}
                </span>
              </span>
            ) : null}
          </div>

          <div className="mx-2 mt-4 text-sm text-vb-ink-secondary md:text-base">
            {props.private ? (
              <p className="leading-7 whitespace-pre-line break-words text-vb-ink-muted">
                该文章已加密，点击「阅读全文」并输入密码后方可查看。
              </p>
            ) : summary ? (
              <RenderedMarkdown
                html={renderedSummary}
                content={summary}
                codeMaxLines={props.codeMaxLines}
                embedded
              />
            ) : null}
          </div>
        </div>

        <div className="mt-5 flex w-full justify-center">
          <Link href={`/post/${props.id}`} target={getTarget(props.openArticleLinksInNewWindow)}>
            <div className="rounded-vb-sm border border-vb-accent px-3 py-1 text-sm font-medium text-vb-accent transition-colors hover:bg-vb-accent hover:text-vb-accent-ink md:text-base">
              阅读全文
            </div>
          </Link>
        </div>
      </div>
    </article>
  );
}
