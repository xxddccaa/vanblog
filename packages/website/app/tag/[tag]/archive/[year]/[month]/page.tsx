import type { Metadata } from 'next';
import TagArchiveMonthPage, { getStaticPaths, getStaticProps } from '../../../../../../page-modules/tag/[tag]/archive/[year]/[month]';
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
  params: Promise<{ tag: string; year: string; month: string }>;
}): Promise<Metadata> {
  const { tag, year, month } = await params;
  const decodedTag = safeDecodeRouteParam(tag);
  const decodedYear = safeDecodeRouteParam(year);
  const decodedMonth = safeDecodeRouteParam(month);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedTag} - ${decodedYear}年${decodedMonth}月归档`,
    `/tag/${encodeURIComponent(decodedTag)}/archive/${encodeURIComponent(decodedYear)}/${encodeURIComponent(decodedMonth)}`,
  );
}

export default async function TagArchiveMonthRoute({ params }: { params: Promise<{ tag: string; year: string; month: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <TagArchiveMonthPage {...props} />;
}
