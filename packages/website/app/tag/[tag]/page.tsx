import type { Metadata } from 'next';
import TagArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/tag/[tag]';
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
  params: Promise<{ tag: string }>;
}): Promise<Metadata> {
  const { tag } = await params;
  const decodedTag = safeDecodeRouteParam(tag);
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedTag} - 标签`,
    `/tag/${encodeURIComponent(decodedTag)}`,
  );
}

export default async function TagArchiveRoute({ params }: { params: Promise<{ tag: string }> }) {
  const resolvedParams = await params;
  const { props } = await getStaticProps({ params: resolvedParams });
  return <TagArchivePage {...props} />;
}
