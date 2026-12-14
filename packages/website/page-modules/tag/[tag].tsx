import React from 'react';
import ArticleDirectory, { type ArticleDirectoryProps } from '../../components/ArticleDirectory';
import { getTagArchivePageProps } from '../../utils/getPageProps';
import { revalidate } from '../../utils/loadConfig';
import { safeDecodeRouteParam } from '../../utils/seoMetadata';
import { getPublicMeta } from '../../api/getAllData';

export interface TagArchivePageProps extends ArticleDirectoryProps {
  tag: string;
}

export default function TagArchivePage({ tag, ...props }: TagArchivePageProps) {
  return <ArticleDirectory {...props} kind="tag" name={tag} />;
}

export async function getStaticPaths() {
  const data = await getPublicMeta();
  const paths = data.tags.map((tag) => ({
    params: {
      tag,
    },
  }));
  return {
    paths,
    fallback: 'blocking',
  };
}

export async function getStaticProps({
  params,
  page = 1,
}: {
  params: { tag: string };
  page?: number;
}) {
  return {
    props: await getTagArchivePageProps(safeDecodeRouteParam(params.tag), page),
    ...revalidate,
  };
}
