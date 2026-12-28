'use client';

import React, { useId, useState } from 'react';
import dayjs from 'dayjs';
import Link from 'next/link';
import { type CategorySummaryItem, getCategoryArticles } from '../../api/getArticles';
import type { Article } from '../../types/article';
import { getArticlePath } from '../../utils/getArticlePath';
import styles from '../../styles/directory.module.css';
import { getTarget } from '../Link/tools';
import SectionHeading from '../SectionHeading';

interface CategoryPageProps {
  summaries: CategorySummaryItem[];
  openArticleLinksInNewWindow: boolean;
  showTags?: boolean;
}

function CategoryEntry({
  summary,
  index,
  maxCount,
  target,
  showTags,
}: {
  summary: CategorySummaryItem;
  index: number;
  maxCount: number;
  target: string;
  showTags?: boolean;
}) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [articles, setArticles] = useState<Article[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setFailed(false);
    setLoading(true);
    try {
      setArticles(await getCategoryArticles(summary.name));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className={styles.entry}>
      <div
        className={styles.row}
        data-empty={summary.articleCount === 0 ? 'true' : undefined}
      >
        <span className={styles.index} aria-hidden="true">
          {String(index + 1).padStart(2, '0')}
        </span>
        <Link href={`/category/${encodeURIComponent(summary.name)}`} target={target}>
          {summary.name}
        </Link>
        <button
          type="button"
          aria-controls={panelId}
          aria-expanded={expanded}
          aria-label={`${expanded ? '收起' : '展开'}${summary.name}的文章`}
          onClick={() => {
            if (!expanded && !articles && !loading) void load();
            setExpanded(!expanded);
          }}
        >
          <span className={styles.meter} aria-hidden="true">
            <span style={{ width: `${(summary.articleCount / maxCount) * 100}%` }} />
          </span>
          {summary.articleCount} 篇文章
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div id={panelId} hidden={!expanded} className={styles.articles} aria-busy={loading}>
        {loading && (
          <p role="status" className={styles.notice}>
            正在加载文章…
          </p>
        )}
        {failed && (
          <p role="alert" className={styles.notice}>
            加载失败，<button onClick={load}>重试</button>
          </p>
        )}
        {articles?.length === 0 && <p className={styles.notice}>暂无文章</p>}
        {expanded &&
          articles?.map((article) => (
            <Link
              key={article.id}
              href={`/post/${getArticlePath(article)}`}
              target={target}
              title={article.title}
            >
              <span className={styles.postMain}>
                <span className={styles.articleTitle}>{article.title}</span>
                {showTags && !!article.tags?.length && (
                  <span className={styles.postMeta}>
                    {article.tags.map((tag) => (
                      <span className={styles.postTag} key={tag}>
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <time className={styles.postDate} dateTime={article.createdAt}>
                {dayjs(article.createdAt).format('YYYY-MM-DD')}
              </time>
            </Link>
          ))}
      </div>
    </section>
  );
}

export default function CategoryPage(props: CategoryPageProps) {
  const maxCount = props.summaries.reduce((max, item) => Math.max(max, item.articleCount), 1);
  return (
    <div className={`vb-surface-card card-shadow ${styles.directory}`}>
      <SectionHeading kind="category" title="分类" meta={`共 ${props.summaries.length} 个分类`} />
      {props.summaries.map((summary, index) => (
        <CategoryEntry
          key={summary.name}
          summary={summary}
          index={index}
          maxCount={maxCount}
          target={getTarget(props.openArticleLinksInNewWindow)}
          showTags={props.showTags}
        />
      ))}
      {!props.summaries.length && <p className={styles.notice}>还没有公开分类</p>}
    </div>
  );
}
