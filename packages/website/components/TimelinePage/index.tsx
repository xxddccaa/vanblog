'use client';

import dayjs from 'dayjs';
import React, { useEffect, useRef, useState } from 'react';
import { getTimelineArticlesByYear, type TimelineSummaryItem } from '../../api/getArticles';
import { getArticleCategories, type Article } from '../../types/article';
import { getArticlePath } from '../../utils/getArticlePath';
import Link from '../Link';
import { getTarget } from '../Link/tools';
import SectionHeading from '../SectionHeading';

import styles from './timeline.module.css';

interface TimelinePageProps {
  summaries: TimelineSummaryItem[];
  openArticleLinksInNewWindow: boolean;
  pageTitle?: string;
  defaultExpanded?: boolean;
}

function TimelineArticle({ article, target }: { article: Article; target: string }) {
  const date = dayjs(article.createdAt);
  const categories = getArticleCategories(article).slice(0, 3);
  const tags = article.tags || [];

  return (
    <li>
      <Link
        className={styles.article}
        href={`/post/${getArticlePath(article)}`}
        target={target}
        title={article.title}
      >
        <span className={styles.articleRow}>
          <span className={styles.articleTitle}>{article.title}</span>
          {(categories.length > 0 || tags.length > 0) && (
            <span className={styles.details}>
              {categories.map((category) => (
                <span className={styles.category} key={category}>
                  {category}
                </span>
              ))}
              {tags.map((tag) => (
                <span className={styles.tag} key={`tag-${tag}`}>
                  {tag}
                </span>
              ))}
            </span>
          )}
        </span>
        <time className={styles.articleDate} dateTime={date.format('YYYY-MM-DD')}>
          {date.format('MM-DD')}
        </time>
      </Link>
    </li>
  );
}

function TimelineYear({
  year,
  articleCount,
  defaultExpanded,
  target,
}: TimelineSummaryItem & {
  defaultExpanded?: boolean;
  target: string;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded ?? false);
  const [articles, setArticles] = useState<Article[]>();
  const [loading, setLoading] = useState(defaultExpanded ?? false);
  const pending = useRef(false);

  useEffect(() => {
    if (!loading || pending.current) return;
    pending.current = true;
    void getTimelineArticlesByYear(year)
      .then((entries) => {
        setArticles(
          [...entries].sort(
            (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
          ),
        );
      })
      .catch(() => setArticles(undefined))
      .finally(() => {
        pending.current = false;
        setLoading(false);
      });
  }, [loading, year]);

  const toggle = () => {
    if (!expanded && !articles) setLoading(true);
    setExpanded(!expanded);
  };

  return (
    <section className={styles.year}>
      <h2>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls={`timeline-${year}`}
          onClick={toggle}
        >
          {year}
          <span className={styles.count}>{articleCount} 篇文章</span>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="m6 9 6 6 6-6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </h2>
      <div id={`timeline-${year}`} hidden={!expanded} className={styles.panel}>
        {expanded &&
          (articles?.length ? (
            <ul>
              {articles.map((article) => (
                <TimelineArticle key={article.id} article={article} target={target} />
              ))}
            </ul>
          ) : (
            <p className={styles.status} role="status">
              {loading ? '正在加载文章列表…' : articles ? '暂无文章' : '加载失败，请收起后重新展开'}
            </p>
          ))}
      </div>
    </section>
  );
}

export default function TimelinePage(props: TimelinePageProps) {
  const articleCount = props.summaries.reduce((total, item) => total + item.articleCount, 0);
  return (
    <div className={`vb-surface-card card-shadow ${styles.archive}`}>
      <SectionHeading
        kind="timeline"
        title={props.pageTitle || '时间线'}
        meta={`${props.summaries.length} 个年份 · ${articleCount} 篇文章`}
        visuallyHidden
      />
      {props.summaries.map((summary, index) => (
        <TimelineYear
          key={summary.year}
          {...summary}
          defaultExpanded={props.defaultExpanded && index === 0}
          target={getTarget(props.openArticleLinksInNewWindow)}
        />
      ))}
      {!props.summaries.length && <p className={styles.status}>暂无文章</p>}
    </div>
  );
}
