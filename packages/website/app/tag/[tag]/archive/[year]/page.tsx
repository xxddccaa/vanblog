import type { Metadata } from 'next';
import TagArchiveYearPage, { getStaticPaths, getStaticProps } from '../../../../../page-modules/tag/[tag]/archive/[year]';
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
  params: Promise<{ tag: string; year: string }>;
}): Promise<Metadata> {
  const { tag, year } = await params;
  const decodedTag = safeDecodeRouteParam(tag);
  const decodedYear = safeDecodeRouteParam(year);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedTag} - ${decodedYear}年归档`,
    `/tag/${encodeURIComponent(decodedTag)}/archive/${encodeURIComponent(decodedYear)}`,
  );
}

export default async function TagArchiveYearRoute({ params }: { params: Promise<{ tag: string; year: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <TagArchiveYearPage {...props} />;
}
