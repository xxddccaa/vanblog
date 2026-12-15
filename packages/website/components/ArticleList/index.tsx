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
            className="block"
          >
            <div className="group flex flex-nowrap items-center justify-between gap-3 border-b border-dashed border-gray-200 pb-1.5 cursor-pointer hover:border-gray-400 dark:border-dark-2 dark:hover:border-nav-dark-light">
              <div
                className="flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap"
                style={{
                  WebkitMaskImage:
                    "linear-gradient(to right, #000 calc(100% - 28px), transparent 100%)",
                  maskImage:
                    "linear-gradient(to right, #000 calc(100% - 28px), transparent 100%)",
                }}
              >
                <span className="shrink-0 text-sm font-medium text-gray-600 group-hover:text-gray-800 dark:text-dark dark:group-hover:text-dark [&_span]:w-auto">
                  <TruncatedTitle title={article.title} />
                </span>
                {categories.length > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    {categories.map((category) => (
                      <span
                        key={`${article.id}-${category}`}
                        className="shrink-0 whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-600 dark:bg-gray-700 dark:text-dark-light"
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
                        className="shrink-0 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                      >
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <time
                dateTime={article.createdAt}
                className="shrink-0 whitespace-nowrap text-xs tabular-nums text-gray-400 group-hover:text-gray-600 dark:text-dark-400 dark:group-hover:text-dark-light"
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
          className="block"
        >
          <div className="dark:border-dark-2 dark:hover:border-nav-dark-light flex items-center border-b pb-1 border-dashed cursor-pointer group border-gray-200 hover:border-gray-400 ">
            <div className="text-gray-400 flex-grow-0 flex-shrink-0 text-sm  group-hover:text-gray-600 dark:text-dark-400 dark:group-hover:text-dark-light">
              {dayjs(article.createdAt).format("YYYY-MM-DD")}
            </div>
            <div className="ml-2 md:ml-4 text-base flex-grow flex-shrink overflow-hidden text-gray-600 group-hover:text-gray-800 dark:text-dark dark:group-hover:text-dark">
              {article.title}
            </div>
            {categories.length > 0 && (
              <div className="ml-2 hidden flex-wrap gap-1 md:flex">
                {categories.slice(0, 3).map((category) => (
                  <span
                    key={`${article.id}-${category}`}
                    className="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-600 dark:bg-gray-700 dark:text-dark-light"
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
                    className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-full"
                  >
                    {tag}
                  </span>
                ))}
                {tags.length > 3 && (
                  <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-full">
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
