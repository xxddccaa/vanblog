import React from 'react';
import AuthorCard, { type AuthorCardProps } from '../AuthorCard';
import ArchiveArticleList, { type ArchiveArticle } from '../ArchiveArticleList';
import Link from 'next/link';
import { directoryPageHref } from '../../app/route-helpers';
import SectionHeading from '../SectionHeading';
import Layout from '../Layout';
import type { LayoutProps } from '../../utils/getLayoutProps';
import styles from '../../styles/directory.module.css';

export interface ArticleDirectoryProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  articles: ArchiveArticle[];
  page: number;
  total: number;
  totalPages: number;
}

export default function ArticleDirectory(
  props: ArticleDirectoryProps & { kind: 'tag' | 'category'; name: string },
) {
  const label = props.kind === 'tag' ? '标签' : '分类';
  const title = props.kind === 'tag' ? `# ${props.name}` : props.name;
  const basePath = `/${props.kind}/${encodeURIComponent(props.name)}`;
  const pageHref = (page: number) => directoryPageHref(basePath, page);
  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title={props.name}
      sideBar={<AuthorCard option={props.authorCardProps}></AuthorCard>}
    >
      <section className={`vb-surface-card card-shadow ${styles.directory}`}>
        <Link href={`/${props.kind}`} className={styles.back}>
          ← 全部{label}
        </Link>
        <SectionHeading kind={props.kind} title={title} meta={`共 ${props.total} 篇文章`} />
        <ArchiveArticleList
          articles={props.articles}
          openArticleLinksInNewWindow={props.layoutProps.openArticleLinksInNewWindow === 'true'}
          hideCategory={props.kind === 'category'}
          excludeTag={props.kind === 'tag' ? props.name : undefined}
        />
        {!props.articles.length && (
          <p className={styles.notice}>
            {props.page > 1 ? (
              <Link href={basePath}>本页暂无文章，返回第一页</Link>
            ) : (
              `该${label}下暂无公开文章`
            )}
          </p>
        )}
        {props.totalPages > 1 && props.page <= props.totalPages && (
          <nav className={styles.pages} aria-label="文章分页">
            {props.page > 1 && <Link href={pageHref(props.page - 1)}>上一页</Link>}
            <span>
              {props.page} / {props.totalPages}
            </span>
            {props.page < props.totalPages && <Link href={pageHref(props.page + 1)}>下一页</Link>}
          </nav>
        )}
      </section>
    </Layout>
  );
}
