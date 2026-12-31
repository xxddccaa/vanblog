import React from "react";
import Link from "../Link";
import { useEffect, useMemo, useState } from "react";
import { getArticleNavByIdOrPathname } from "../../api/getArticles";
import { getTarget } from "../Link/tools";
import { getArticlePath } from "../../utils/getArticlePath";
import { splitLeadingEmoji } from "../../utils/splitLeadingEmoji";

interface ArticleNavItem {
  id: number;
  title: string;
  pathname?: string;
}

export type ArticleNavigation = { pre?: ArticleNavItem; next?: ArticleNavItem };

export function PostBottom(props: {
  staticNav?: ArticleNavigation;
  initialNav?: ArticleNavigation;
  type: "overview" | "article" | "about";
  id: number | string;
  lock: boolean;
  tags?: string[];
  openArticleLinksInNewWindow: boolean;
}) {
  const [loadedNav, setNav] = useState<ArticleNavigation>(props.initialNav ?? {});
  const nav = props.staticNav ?? props.initialNav ?? loadedNav;

  const show = useMemo(() => {
    if (props.type == "article" && !props.lock) {
      return true;
    }
    return false;
  }, [props]);

  useEffect(() => {
    if (props.staticNav || props.initialNav !== undefined) return;
    let active = true;

    if (!show) {
      setNav({});
      return;
    }

    void getArticleNavByIdOrPathname(String(props.id)).then((result) => {
      if (active) {
        setNav(result);
      }
    });

    return () => {
      active = false;
    };
  }, [props.id, props.initialNav, props.staticNav, show]);

  const prevTitle = splitLeadingEmoji(nav.pre?.title);
  const nextTitle = splitLeadingEmoji(nav.next?.title);

  return show ? (
    <div className="mt-6">
      <div className="mt-2 grid grid-cols-1 gap-4 border-t border-vb-border pt-4 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          {nav.pre?.id && (
            <Link
              href={`/post/${getArticlePath(nav.pre)}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
              className="group block"
            >
              <div className="text-xs text-vb-ink-muted">上一篇</div>
              <div className="mt-1 flex min-h-6 items-center gap-1.5 leading-6 text-vb-ink-secondary transition-colors group-hover:text-vb-accent">
                {prevTitle.emoji && (
                  <span className="shrink-0 leading-none" aria-hidden="true">
                    {prevTitle.emoji}
                  </span>
                )}
                <span className="line-clamp-2 break-words">{prevTitle.text}</span>
              </div>
            </Link>
          )}
        </div>
        <div className="min-w-0 sm:text-right">
          {nav.next?.id && (
            <Link
              href={`/post/${getArticlePath(nav.next)}`}
              target={getTarget(props.openArticleLinksInNewWindow)}
              className="group block"
            >
              <div className="text-xs text-vb-ink-muted">下一篇</div>
              <div className="mt-1 flex min-h-6 items-center gap-1.5 leading-6 text-vb-ink-secondary transition-colors group-hover:text-vb-accent sm:justify-end">
                {nextTitle.emoji && (
                  <span className="shrink-0 leading-none" aria-hidden="true">
                    {nextTitle.emoji}
                  </span>
                )}
                <span className="line-clamp-2 break-words">{nextTitle.text}</span>
              </div>
            </Link>
          )}
        </div>
      </div>
    </div>
  ) : null;
}
