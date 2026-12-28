import React from "react";
import dayjs from "dayjs";
import Link from "next/link";

import { getTarget } from "../Link/tools";
import { getArticleCategories, type Article } from "../../types/article";
import { getArticlePath } from "../../utils/getArticlePath";
import TruncatedTitle from "../TruncatedTitle";

export default (props: {
  articles: Article[];
  showYear?: boolean;
  openArticleLinksInNewWindow: boolean;
  onClick?: () => void;
  showTags?: boolean;
  truncateTitle?: boolean;
}) => (
  <div className="space-y-2" onClick={props.onClick}>
    {props.articles.map((article) => {
      const categories = getArticleCategories(article);
      const tags = article.tags || [];
      if (props.truncateTitle) {
        return (
          <Link
            href={`/post/${getArticlePath(article)}`}
            key={article.id}
            title={article.title}
            target={getTarget(props.openArticleLinksInNewWindow)}
            className="block rounded-vb-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
          >
            <div className="group flex flex-nowrap items-center justify-between gap-3 border-b border-dashed border-vb-border pb-1.5 cursor-pointer transition-colors hover:border-vb-border-strong">
              <div
                className="flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap"
                style={{
                  WebkitMaskImage:
                    "linear-gradient(to right, #000 calc(100% - 28px), transparent 100%)",
                  maskImage:
                    "linear-gradient(to right, #000 calc(100% - 28px), transparent 100%)",
                }}
              >
                <span className="shrink-0 text-sm font-medium text-vb-ink-secondary group-hover:text-vb-ink [&_span]:w-auto">
                  <TruncatedTitle title={article.title} />
                </span>
                {categories.length > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {categories.map((category) => (
                      <span
                        key={`${article.id}-${category}`}
                        className="shrink-0 whitespace-nowrap rounded-vb-pill bg-vb-accent-soft px-2 py-0.5 text-xs text-vb-accent"
                      >
                        {category}
                      </span>
                    ))}
                  </span>
                )}
                {props.showTags && tags.length > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {tags.map((tag, index) => (
                      <span
                        key={`${article.id}-tag-${index}`}
                        className="shrink-0 whitespace-nowrap rounded-vb-pill bg-vb-surface-muted px-2 py-0.5 text-xs text-vb-ink-secondary"
                      >
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <time
                dateTime={article.createdAt}
                className="shrink-0 whitespace-nowrap text-xs tabular-nums text-vb-ink-muted group-hover:text-vb-ink-secondary"
              >
                {dayjs(article.createdAt).format("YYYY-MM-DD")}
              </time>
            </div>
          </Link>
        );
      }
      return (
        <Link
          href={`/post/${getArticlePath(article)}`}
          key={article.id}
          target={getTarget(props.openArticleLinksInNewWindow)}
          className="block rounded-vb-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
        >
          <div className="group flex items-center border-b border-dashed border-vb-border pb-1 cursor-pointer transition-colors hover:border-vb-border-strong">
            <div className="flex-grow-0 flex-shrink-0 text-sm text-vb-ink-muted group-hover:text-vb-ink-secondary">
              {dayjs(article.createdAt).format("YYYY-MM-DD")}
            </div>
            <div className="ml-2 md:ml-4 text-base flex-grow flex-shrink overflow-hidden text-vb-ink-secondary group-hover:text-vb-ink">
              {article.title}
            </div>
            {categories.length > 0 && (
              <div className="ml-2 hidden flex-wrap gap-1 md:flex">
                {categories.slice(0, 3).map((category) => (
                  <span
                    key={`${article.id}-${category}`}
                    className="rounded-vb-pill bg-vb-accent-soft px-2 py-1 text-xs text-vb-accent"
                  >
                    {category}
                  </span>
                ))}
              </div>
            )}
            {props.showTags && tags.length > 0 && (
              <div className="ml-2 flex flex-wrap gap-1">
                {tags.slice(0, 3).map((tag, index) => (
                  <span
                    key={index}
                    className="rounded-vb-pill bg-vb-surface-muted px-2 py-1 text-xs text-vb-ink-secondary"
                  >
                    {tag}
                  </span>
                ))}
                {tags.length > 3 && (
                  <span className="rounded-vb-pill bg-vb-surface-muted px-2 py-1 text-xs text-vb-ink-secondary">
                    +{tags.length - 3}
                  </span>
                )}
              </div>
            )}
          </div>
        </Link>
      );
    })}
  </div>
);
