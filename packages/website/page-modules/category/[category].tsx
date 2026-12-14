import React from "react";
import ArticleDirectory, { type ArticleDirectoryProps } from "../../components/ArticleDirectory";
import { getCategoryArchivePageProps } from "../../utils/getPageProps";
import { revalidate } from "../../utils/loadConfig";
import { safeDecodeRouteParam } from "../../utils/seoMetadata";
import { getPublicMeta } from "../../api/getAllData";

export interface CategoryArchivePageProps extends ArticleDirectoryProps {
  category: string;
}

export default function CategoryArchivePage({ category, ...props }: CategoryArchivePageProps) {
  return <ArticleDirectory {...props} kind="category" name={category} />;
}

export async function getStaticPaths() {
  const data = await getPublicMeta();
  const paths = data.meta.categories.map((category) => ({
    params: {
      category,
    },
  }));

  return {
    paths,
    fallback: "blocking",
  };
}

export async function getStaticProps({
  params,
  page = 1,
}: {
  params: { category: string };
  page?: number;
}) {
  return {
    props: await getCategoryArchivePageProps(safeDecodeRouteParam(params.category), page),
    ...revalidate,
  };
}
