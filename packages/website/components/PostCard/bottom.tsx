import React from "react";
import Link from "../Link";
import { useEffect, useMemo, useState } from "react";
import { getArticleNavByIdOrPathname } from "../../api/getArticles";
import { getTarget } from "../Link/tools";
import { getArticlePath } from "../../utils/getArticlePath";

interface ArticleNavItem {
  id: number;
  title: string;
  pathname?: string;
}

export type ArticleNavigation = { pre?: ArticleNavItem; next?: ArticleNavItem };

export function PostBottom(props: {
  staticNav?: ArticleNavigation;
  type: "overview" | "article" | "about";
  id: number | string;
  lock: boolean;
  tags?: string[];
  openArticleLinksInNewWindow: boolean;
}) {
  const [loadedNav, setNav] = useState<ArticleNavigation>({});
  const nav = props.staticNav ?? loadedNav;

  const show = useMemo(() => {
    if (props.type == "article" && !props.lock) {
      return true;
    }
    return false;
  }, [props]);

  useEffect(() => {
    if (props.staticNav) return;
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
  }, [props.id, props.staticNav, show]);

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
              <div className="mt-1 line-clamp-2 break-words text-vb-ink-secondary transition-colors group-hover:text-vb-accent">
                {nav.pre?.title}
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
              <div className="mt-1 line-clamp-2 break-words text-vb-ink-secondary transition-colors group-hover:text-vb-accent">
                {nav.next?.title}
              </div>
            </Link>
          )}
        </div>
      </div>
    </div>
  ) : null;
}
