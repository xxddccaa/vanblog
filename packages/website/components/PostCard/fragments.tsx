import React, { useEffect, useState } from "react";
import { ArticleFragments, getArticleFragmentsByIdOrPathname } from "../../api/getArticles";
import ArticleList from "../ArticleList";

export default function PostFragments(props: {
  id: number | string;
  initialFragments?: ArticleFragments;
  openArticleLinksInNewWindow: boolean;
  enableComment?: string | boolean;
}) {
  const [loadedData, setData] = useState<ArticleFragments | null>(props.initialFragments ?? null);
  const data = props.initialFragments ?? loadedData;

  useEffect(() => {
    if (props.initialFragments !== undefined) {
      return;
    }
    let active = true;

    void getArticleFragmentsByIdOrPathname(String(props.id), 4).then((result) => {
      if (active) {
        setData(result);
      }
    });

    return () => {
      active = false;
    };
  }, [props.id, props.initialFragments]);

  const relatedArticles = data?.related || [];
  if (!data || relatedArticles.length === 0) {
    return null;
  }

  const showCommentCount =
    props.enableComment === "true" || props.enableComment === true;

  return (
    <div className="mt-6 border-t border-vb-border pt-4">
      {showCommentCount && (
        <div className="mb-3 text-sm text-vb-ink-muted">
          当前文章评论数：{data.commentCount ?? 0}
        </div>
      )}
      <div className="border-l-2 border-vb-border-strong pl-3">
        <div className="mb-2 text-sm font-semibold text-vb-ink">
          相关文章
        </div>
        <ArticleList
          articles={relatedArticles}
          showYear={false}
          openArticleLinksInNewWindow={props.openArticleLinksInNewWindow}
          showTags={true}
          truncateTitle
        />
      </div>
    </div>
  );
}
