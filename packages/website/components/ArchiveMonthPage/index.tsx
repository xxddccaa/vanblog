import React from 'react';
import ArchiveArticleList from '../ArchiveArticleList';
import SectionHeading from '../SectionHeading';
import styles from '../../styles/directory.module.css';
import { Article } from '../../types/article';

export default function ArchiveMonthPage(props: {
  title: string;
  description: string;
  articles: Article[];
  openArticleLinksInNewWindow: boolean;
}) {
  return (
    <section
      aria-label={props.description}
      className={`vb-surface-card card-shadow ${styles.directory}`}
    >
      <SectionHeading
        kind="archive"
        title={props.title}
        meta={`共 ${props.articles.length} 篇文章`}
      />
      <ArchiveArticleList
        articles={props.articles}
        openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
      />
    </section>
  );
}
