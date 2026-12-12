import type { Metadata } from 'next';
import ArchiveMonthPage, { getStaticPaths, getStaticProps } from '../../../../page-modules/archive/[year]/[month]';
import { getPublicMeta } from '../../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../../utils/seoMetadata';
import { toStaticParams } from '../../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ year: string; month: string }>;
}): Promise<Metadata> {
  const { year, month } = await params;
  const decodedYear = safeDecodeRouteParam(year);
  const decodedMonth = safeDecodeRouteParam(month);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedYear}年${decodedMonth}月归档`,
    `/archive/${encodeURIComponent(decodedYear)}/${encodeURIComponent(decodedMonth)}`,
  );
}

export default async function ArchiveMonthRoute({ params }: { params: Promise<{ year: string; month: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <ArchiveMonthPage {...props} />;
}
