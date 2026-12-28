'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import AuthorCard, { type AuthorCardProps } from '../components/AuthorCard';
import Layout from '../components/Layout';
import SectionHeading from '../components/SectionHeading';
import { getTarget } from '../components/Link/tools';
import type { LayoutProps } from '../utils/getLayoutProps';
import {
  defaultTagQuery,
  fetchTagPage,
  filterTagPage,
  type TagPageData,
  type TagQuery,
} from '../api/tagPage';
import styles from '../styles/directory.module.css';

export interface TagPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  initialPage: TagPageData;
  unavailable?: boolean;
}

export default function TagPage(props: TagPageProps) {
  const [source, setSource] = useState(props.unavailable ? null : props.initialPage);
  const [page, setPage] = useState(props.initialPage);
  const [query, setQuery] = useState(defaultTagQuery);
  const [keyword, setKeyword] = useState('');
  const [failed, setFailed] = useState<TagQuery | null>(props.unavailable ? defaultTagQuery : null);
  const [loading, setLoading] = useState(false);
  const complete = source !== null && source.total === source.tags.length;
  const tagCounts = page.tags
    .map((tag) => tag.articleCount)
    .filter((count): count is number => typeof count === 'number' && Number.isFinite(count));
  const minTagCount = tagCounts.length ? Math.min(...tagCounts) : 0;
  const maxTagCount = tagCounts.length ? Math.max(...tagCounts) : 0;

  function getTagFontSize(articleCount?: number): string | undefined {
    if (typeof articleCount !== 'number' || !Number.isFinite(articleCount)) return undefined;
    if (maxTagCount <= minTagCount) return articleCount > 0 ? '13.5px' : '12px';
    const ratio = Math.min(1, Math.max(0, (articleCount - minTagCount) / (maxTagCount - minTagCount)));
    return `${Math.round((12 + ratio * 3) * 100) / 100}px`;
  }

  async function apply(next: TagQuery) {
    if (loading) return;
    setFailed(null);
    if (complete) {
      setPage(filterTagPage(source, next));
      setQuery(next);
      return;
    }
    setLoading(true);
    try {
      const result = await fetchTagPage(next);
      if (!next.search && next.page === 1) setSource(result);
      setPage(result);
      setQuery(next);
    } catch {
      setFailed(next);
    } finally {
      setLoading(false);
    }
  }

  function sort(sortBy: TagQuery['sortBy']) {
    const sortOrder =
      query.sortBy === sortBy
        ? query.sortOrder === 'desc'
          ? 'asc'
          : 'desc'
        : sortBy === 'name'
          ? 'asc'
          : 'desc';
    void apply({ ...query, page: 1, sortBy, sortOrder });
  }

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="标签"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <SectionHeading
          kind="tag"
          title="标签"
          meta={`共 ${source?.total ?? props.initialPage.total} 个标签`}
        />
        <div className={styles.tools}>
          <form
            className={styles.search}
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              void apply({ ...query, search: keyword.trim(), page: 1 });
            }}
          >
            <input
              type="search"
              placeholder="查找标签"
              aria-label="查找标签"
              value={keyword}
              disabled={loading}
              onChange={(event) => {
                const value = event.target.value;
                setKeyword(value);
                if (complete || !value) void apply({ ...query, search: value.trim(), page: 1 });
              }}
            />
            <button type="submit" aria-label="搜索" disabled={loading}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="10" cy="10" r="7" />
                <path d="m15 15 6 6" />
              </svg>
            </button>
          </form>
          <div className={styles.sort}>
            {(['articleCount', 'name'] as const).map((key) => (
              <button
                type="button"
                key={key}
                disabled={loading}
                aria-pressed={query.sortBy === key}
                onClick={() => sort(key)}
              >
                {key === 'name' ? '名称' : '文章数'}
                {query.sortBy === key && (query.sortOrder === 'asc' ? ' ↑' : ' ↓')}
              </button>
            ))}
          </div>
        </div>
        {failed && (
          <p role="alert" className={styles.notice}>
            标签统计暂时不可用，<button onClick={() => void apply(failed)}>重试</button>
          </p>
        )}
        <div aria-live="polite" aria-busy={loading}>
          {query.search && <p className={styles.notice}>找到 {page.total} 个匹配标签</p>}
          {!page.tags.length && !failed && !query.search && (
            <p className={styles.notice}>还没有公开标签</p>
          )}
          <div className={styles.tags}>
            {page.tags.map((tag) => (
              <Link
                key={tag.name}
                href={`/tag/${encodeURIComponent(tag.name)}`}
                target={getTarget(props.layoutProps.openArticleLinksInNewWindow === 'true')}
                className={styles.tag}
                style={{ fontSize: getTagFontSize(tag.articleCount) }}
              >
                <span className={styles.name}>{tag.name}</span>
                {tag.articleCount != null && (
                  <span className={styles.count} aria-label={`${tag.articleCount} 篇文章`}>
                    {tag.articleCount}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </div>
        {page.totalPages > 1 && (
          <nav className={styles.pages} aria-label="标签分页">
            <button
              disabled={loading || page.page <= 1}
              onClick={() => void apply({ ...query, page: page.page - 1 })}
            >
              上一页
            </button>
            <span>
              {page.page} / {page.totalPages}
            </span>
            <button
              disabled={loading || page.page >= page.totalPages}
              onClick={() => void apply({ ...query, page: page.page + 1 })}
            >
              下一页
            </button>
          </nav>
        )}
      </section>
    </Layout>
  );
}
