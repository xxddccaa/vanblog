import React from "react";
import Link from "next/link";
import AuthorCard, { AuthorCardProps } from "../components/AuthorCard";
import Layout from "../components/Layout";
import OverviewPostCard from "../components/OverviewPostCard";
import { Article } from "../types/article";
import { LayoutProps } from "../utils/getLayoutProps";
import { getIndexPageProps } from "../utils/getPageProps";
import { revalidate } from "../utils/loadConfig";
import Head from "next/head";
import { getArticlesKeyWord } from "../utils/keywords";
import { getArticlePath } from "../utils/getArticlePath";
import { getTarget } from "../components/Link/tools";
export interface IndexPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  currPage: number;
  totalPosts: number;
  articles: Article[];
}
const Home = (props: IndexPageProps) => {
  const homeLayout = props.layoutProps.styleConfig?.layout?.home || "classic-sidebar";
  const sideBar =
    homeLayout === "classic-sidebar" ? (
      <AuthorCard option={props.authorCardProps}></AuthorCard>
    ) : null;

  const listClassName =
    homeLayout === "magazine-grid"
      ? "grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5"
      : homeLayout === "minimal-list"
        ? "mx-auto max-w-3xl space-y-3"
        : "space-y-3 md:space-y-5";

  return (
    <Layout
      option={props.layoutProps}
      contentWidthMode={props.layoutProps.articleWidthMode}
      title={props.layoutProps.siteName}
      sideBar={sideBar}
    >
      <Head>
        <meta
          name="keywords"
          content={getArticlesKeyWord(props.articles).join(",")}
        ></meta>
      </Head>
      <div className={listClassName} data-vb-home-feed={homeLayout}>
        {props.articles.map((article, index) => {
          const cardVariant =
            homeLayout === "minimal-list"
              ? "compact"
              : homeLayout === "magazine-grid" && index === 0
                ? "featured"
                : "default";
          const card = (
            <OverviewPostCard
              showEditButton={props.layoutProps.showEditButton === "true"}
              showExpirationReminder={
                props.layoutProps.showExpirationReminder == "true"
              }
              openArticleLinksInNewWindow={
                props.layoutProps.openArticleLinksInNewWindow == "true"
              }
              private={article.private}
              top={article.top || 0}
              id={getArticlePath(article)}
              key={article.id}
              title={article.title}
              updatedAt={new Date(article.updatedAt)}
              createdAt={new Date(article.createdAt)}
              catelog={article.category}
              categories={article.categories}
              content={article.content || ""}
              enableComment={props.layoutProps.enableComment}
              codeMaxLines={props.layoutProps.codeMaxLines}
              variant={cardVariant}
            />
          );
          if (homeLayout === "magazine-grid") {
            return (
              <div
                key={article.id}
                className={index === 0 ? "md:col-span-2" : undefined}
              >
                {card}
              </div>
            );
          }
          return card;
        })}
      </div>
      <div className="mt-6 rounded-vb-md border border-dashed border-vb-border bg-vb-surface-muted/60 px-5 py-4 text-center">
        <div className="text-sm text-vb-ink-muted">
          首页只保留最新文章，历史内容已迁移到稳定归档页。
        </div>
        <Link
          href="/archive"
          target={getTarget(
            props.layoutProps.openArticleLinksInNewWindow == "true"
          )}
          className="mt-3 inline-flex items-center rounded-vb-sm bg-vb-accent px-4 py-2 text-sm font-medium text-vb-accent-ink transition hover:bg-vb-accent-hover"
        >
          查看全部归档
        </Link>
      </div>
    </Layout>
  );
};

export default Home;
export async function getStaticProps(): Promise<{
  props: IndexPageProps;
  revalidate?: number;
}> {
  return {
    props: await getIndexPageProps(),
    ...revalidate,
  };
}
