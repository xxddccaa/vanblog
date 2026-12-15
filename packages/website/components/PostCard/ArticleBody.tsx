import React from 'react';
import Link from '../Link';
import { encodeQuerystring } from '../../utils/encode';
import { getTarget } from '../Link/tools';

export default function ArticleBody(props: {
  tags?: string[];
  openArticleLinksInNewWindow: boolean;
  compactTop?: boolean;
  children: React.ReactNode;
}) {
  return (
    <>
      {!!props.tags?.length && (
        <div className="mb-2 mt-4 flex flex-wrap items-center gap-2">
          {props.tags.map((tag) => (
            <Link
              key={tag}
              href={`/tag/${encodeQuerystring(tag)}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
              className="max-w-full rounded-vb-pill bg-vb-accent-soft px-2.5 py-0.5 text-xs font-medium text-vb-accent transition-colors hover:bg-vb-accent hover:text-vb-accent-ink"
            >
              {tag}
            </Link>
          ))}
        </div>
      )}
      <div
        className={`${props.compactTop ? 'mt-0' : 'mt-6'} w-full text-sm text-vb-ink-secondary md:text-base vanblog-prose`}
        style={{ lineHeight: 'var(--vb-prose-line-height, 1.78)' }}
      >
        {props.children}
      </div>
    </>
  );
}
