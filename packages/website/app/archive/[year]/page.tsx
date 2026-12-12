import type { Metadata } from 'next';
import ArchiveYearPage, { getStaticPaths, getStaticProps } from '../../../page-modules/archive/[year]';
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
  params: Promise<{ year: string }>;
}): Promise<Metadata> {
  const { year } = await params;
  const decodedYear = safeDecodeRouteParam(year);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedYear}年归档`,
    `/archive/${encodeURIComponent(decodedYear)}`,
  );
}

export default async function ArchiveYearRoute({ params }: { params: Promise<{ year: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <ArchiveYearPage {...props} />;
}
