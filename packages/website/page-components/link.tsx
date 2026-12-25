'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { LinkItem } from '../api/getAllData';
import AuthorCard, { AuthorCardProps } from '../components/AuthorCard';
import Layout from '../components/Layout';
import SectionHeading from '../components/SectionHeading';
import RenderedMarkdown from '../components/RenderedMarkdown';
import Comments from '../components/Comments';
import { LayoutProps } from '../utils/getLayoutProps';
import { resolveLinkRequirementHtml } from '../utils/linkRequirement';
import styles from './link-moment.module.css';

export interface LinkPageDataProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  links: LinkItem[];
  siteUrl: string;
}

export interface LinkPageProps extends LinkPageDataProps {
  initialRenderedHtml: string;
}

function LinkCard({ link }: { link: LinkItem }) {
  const host = link.url.replace(/^https?:\/\//i, '').split('/')[0] || link.url;
  const name = link.name?.trim() || host;
  const subtitle = link.desc?.trim() || host;

  return (
    <a className={styles.site} href={link.url} target="_blank" rel="noopener noreferrer">
      <span className={styles.logo} aria-hidden="true">
        {Array.from(name)[0]}
        {link.logo?.trim() && (
          <img
            src={link.logo.trim()}
            alt=""
            loading="lazy"
            decoding="async"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        )}
      </span>
      <span>
        <strong title={name}>{name}</strong>
        {subtitle !== name && (
          <span className={styles.description} title={subtitle}>
            {subtitle}
          </span>
        )}
      </span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path
          d="M4 12 12 4M4 4h8v8"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </a>
  );
}

export default function LinkPage(props: LinkPageProps) {
  const [url, setUrl] = useState(props.siteUrl || '');

  useEffect(() => {
    if (!props.siteUrl) {
      setUrl(window.location.origin);
    }
  }, [props.siteUrl]);

  const requirementHtml = useMemo(
    () => resolveLinkRequirementHtml(props.initialRenderedHtml, url),
    [props.initialRenderedHtml, url],
  );

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title="友情链接"
      sideBar={<AuthorCard option={props.authorCardProps} />}
    >
      <div className={styles.page}>
        <SectionHeading kind="link" title="友链" meta={`${props.links.length} 个站点`} visuallyHidden />
        {props.links.length ? (
          <div className={styles.sites}>
            {props.links.map((link) => (
              <LinkCard key={`${link.url}${link.name}`} link={link} />
            ))}
          </div>
        ) : (
          <p className={styles.empty} role="status">
            暂无友链
          </p>
        )}
        <div className={styles.requirements}>
          <RenderedMarkdown html={requirementHtml} content="" embedded />
        </div>
      </div>
      <Comments enable={props.layoutProps.enableComment} target="page:link" />
    </Layout>
  );
}
