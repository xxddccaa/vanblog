import type { Metadata } from 'next';
import CategoryArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/category/[category]';
import { getPublicMeta } from '../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../utils/seoMetadata';
import { getDirectoryPage, toStaticParams } from '../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string }>;
}): Promise<Metadata> {
  const { category } = await params;
  const decodedCategory = safeDecodeRouteParam(category);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedCategory} - 分类`,
    `/category/${encodeURIComponent(decodedCategory)}`,
  );
}

export default async function CategoryArchiveRoute({
  params,
  searchParams,
}: {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [resolvedParams, query] = await Promise.all([params, searchParams]);
  const page = getDirectoryPage(query.page);
  const { props } = await getStaticProps({ params: resolvedParams, page });
  return <CategoryArchivePage {...props} />;
}
