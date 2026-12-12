import type { Metadata } from 'next';
import CategoryArchiveMonthPage, { getStaticPaths, getStaticProps } from '../../../../../../page-modules/category/[category]/archive/[year]/[month]';
import { getPublicMeta } from '../../../../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../../../../utils/seoMetadata';
import { toStaticParams } from '../../../../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string; year: string; month: string }>;
}): Promise<Metadata> {
  const { category, year, month } = await params;
  const decodedCategory = safeDecodeRouteParam(category);
  const decodedYear = safeDecodeRouteParam(year);
  const decodedMonth = safeDecodeRouteParam(month);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedCategory} - ${decodedYear}年${decodedMonth}月归档`,
    `/category/${encodeURIComponent(decodedCategory)}/archive/${encodeURIComponent(decodedYear)}/${encodeURIComponent(decodedMonth)}`,
  );
}

export default async function CategoryArchiveMonthRoute({ params }: { params: Promise<{ category: string; year: string; month: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <CategoryArchiveMonthPage {...props} />;
}
