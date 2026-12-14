import type { Metadata } from 'next';
import CategoryArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/category/[category]';
import { getPublicMeta } from '../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../utils/seoMetadata';
import { directoryPageHref, getDirectoryPage, toStaticParams } from '../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

type CategoryRouteProps = {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: CategoryRouteProps): Promise<Metadata> {
  const [{ category }, query, publicMeta] = await Promise.all([params, searchParams, getPublicMeta()]);
  const decodedCategory = safeDecodeRouteParam(category);
  const page = getDirectoryPage(query.page);
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedCategory} - 分类`,
    directoryPageHref(`/category/${encodeURIComponent(decodedCategory)}`, page),
  );
}

export default async function CategoryArchiveRoute({ params, searchParams }: CategoryRouteProps) {
  const [resolvedParams, query] = await Promise.all([params, searchParams]);
  const page = getDirectoryPage(query.page);
  const { props } = await getStaticProps({ params: resolvedParams, page });
  return <CategoryArchivePage {...props} />;
}
