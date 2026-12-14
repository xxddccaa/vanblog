import React from 'react';
import { AuthorCardProps } from '../components/AuthorCard';
import HomeFeed from '../components/HomeFeed';
import { Article } from '../types/article';
import { LayoutProps } from '../utils/getLayoutProps';
import { getIndexPageProps } from '../utils/getPageProps';
import { revalidate } from '../utils/loadConfig';
import { renderHomeArticles } from '../utils/renderMarkdown';

export interface IndexPageProps {
  layoutProps: LayoutProps;
  authorCardProps: AuthorCardProps;
  currPage: number;
  totalPosts: number;
  articles: Article[];
}

const Home = (props: IndexPageProps) => {
  return <HomeFeed {...props} articles={renderHomeArticles(props.articles, props.layoutProps.codeMaxLines)} />;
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
