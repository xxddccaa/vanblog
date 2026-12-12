import type { Metadata } from 'next';
import CategoryArchiveYearPage, { getStaticPaths, getStaticProps } from '../../../../../page-modules/category/[category]/archive/[year]';
import { getPublicMeta } from '../../../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../../../utils/seoMetadata';
import { toStaticParams } from '../../../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string; year: string }>;
}): Promise<Metadata> {
  const { category, year } = await params;
  const decodedCategory = safeDecodeRouteParam(category);
  const decodedYear = safeDecodeRouteParam(year);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedCategory} - ${decodedYear}年归档`,
    `/category/${encodeURIComponent(decodedCategory)}/archive/${encodeURIComponent(decodedYear)}`,
  );
}

export default async function CategoryArchiveYearRoute({ params }: { params: Promise<{ category: string; year: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <CategoryArchiveYearPage {...props} />;
}
