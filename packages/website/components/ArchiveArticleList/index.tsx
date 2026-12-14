import React from 'react';
import dayjs from 'dayjs';
import Link from 'next/link';
import { getArticleCategories, type Article } from '../../types/article';
import { getArticlePath } from '../../utils/getArticlePath';
import { getTarget } from '../Link/tools';
import styles from '../../styles/directory.module.css';

export type ArchiveArticle = Pick<
  Article,
  'id' | 'title' | 'pathname' | 'createdAt' | 'category' | 'categories'
> & { tags?: string[] };

export default function ArchiveArticleList(props: {
  articles: ArchiveArticle[];
  openArticleLinksInNewWindow: boolean;
}) {
  const target = getTarget(props.openArticleLinksInNewWindow);
  return (
    <div>
      {props.articles.map((article) => (
        <Link
          key={article.id}
          href={`/post/${getArticlePath(article)}`}
          target={target}
          className={styles.post}
        >
          <h2>{article.title}</h2>
          <div className={styles.postMeta}>
            {article.createdAt && (
              <time dateTime={article.createdAt}>
                {dayjs(article.createdAt).format('YYYY-MM-DD')}
              </time>
            )}
            {getArticleCategories(article).map((category) => (
              <span key={category}>{category}</span>
            ))}
            {article.tags?.slice(0, 3).map((tag) => <span key={`tag-${tag}`}>#{tag}</span>)}
            {article.tags && article.tags.length > 3 && <span>+{article.tags.length - 3}</span>}
          </div>
        </Link>
      ))}
    </div>
  );
}
