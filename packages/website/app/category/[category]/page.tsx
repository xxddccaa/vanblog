import type { Metadata } from 'next';
import CategoryArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/category/[category]';
import { getPublicMeta } from '../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../utils/seoMetadata';
import { toStaticParams } from '../../route-helpers';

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

export default async function CategoryArchiveRoute({ params }: { params: Promise<{ category: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <CategoryArchivePage {...props} />;
}
