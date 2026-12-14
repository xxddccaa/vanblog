import React, { useEffect, useState } from "react";
import { ArticleFragments, getArticleFragmentsByIdOrPathname } from "../../api/getArticles";
import ArticleList from "../ArticleList";

export default function PostFragments(props: {
  id: number | string;
  openArticleLinksInNewWindow: boolean;
}) {
  const [data, setData] = useState<ArticleFragments | null>(null);

  useEffect(() => {
    let active = true;

    void getArticleFragmentsByIdOrPathname(String(props.id), 4).then((result) => {
      if (active) {
        setData(result);
      }
    });

    return () => {
      active = false;
    };
  }, [props.id]);

  const sections = [
    { key: "related", title: "相关文章", articles: data?.related || [] },
    { key: "latest", title: "最新文章", articles: data?.latest || [] },
    { key: "hot", title: "热门文章", articles: data?.hot || [] },
  ].filter((section) => section.articles.length > 0);

  if (!data && sections.length === 0) {
    return (
      <div className="mt-6 border-t border-vb-border pt-4 text-sm text-vb-ink-muted">
        正在加载文章碎片...
      </div>
    );
  }

  if (!sections.length) {
    return null;
  }

  return (
    <div className="mt-6 border-t border-vb-border pt-4">
      <div className="mb-3 text-sm text-vb-ink-muted">
        当前文章评论数：{data?.commentCount ?? 0}
      </div>
      <div className="space-y-4">
        {sections.map((section) => (
          <div
            key={section.key}
            className="border-l-2 border-vb-border-strong pl-3"
          >
            <div className="mb-2 text-sm font-semibold text-vb-ink">
              {section.title}
            </div>
            <ArticleList
              articles={section.articles}
              showYear={false}
              openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
              showTags={false}
              truncateTitle
            />
          </div>
        ))}
      </div>
    </div>
  );
}
