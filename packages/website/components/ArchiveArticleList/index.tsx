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
  hideCategory?: boolean;
}) {
  const target = getTarget(props.openArticleLinksInNewWindow);
  return (
    <div>
      {props.articles.map((article) => {
        const categories = props.hideCategory ? [] : getArticleCategories(article);
        const tags = article.tags || [];
        const hasPills = categories.length > 0 || tags.length > 0;
        return (
          <Link
            key={article.id}
            href={`/post/${getArticlePath(article)}`}
            target={target}
            className={styles.post}
          >
            <div className={styles.postMain}>
              <h2>{article.title}</h2>
              {hasPills && (
                <div className={styles.postMeta}>
                  {categories.map((category) => (
                    <span className={styles.postTag} key={category}>
                      {category}
                    </span>
                  ))}
                  {tags.slice(0, 3).map((tag) => (
                    <span className={styles.postTag} key={`tag-${tag}`}>
                      {tag}
                    </span>
                  ))}
                  {tags.length > 3 && (
                    <span className={styles.postTag}>+{tags.length - 3}</span>
                  )}
                </div>
              )}
            </div>
            {article.createdAt && (
              <time className={styles.postDate} dateTime={article.createdAt}>
                {dayjs(article.createdAt).format('YYYY-MM-DD')}
              </time>
            )}
          </Link>
        );
      })}
    </div>
  );
}
