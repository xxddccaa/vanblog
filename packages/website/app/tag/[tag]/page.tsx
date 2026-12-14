import type { Metadata } from 'next';
import TagArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/tag/[tag]';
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

export default async function TagArchiveRoute({
  params,
  searchParams,
}: {
  params: Promise<{ tag: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [resolvedParams, query] = await Promise.all([params, searchParams]);
  const page = getDirectoryPage(query.page);
  const { props } = await getStaticProps({ params: resolvedParams, page });
  return <TagArchivePage {...props} />;
}
