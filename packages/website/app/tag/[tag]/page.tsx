import type { Metadata } from 'next';
import TagArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/tag/[tag]';
import { getPublicMeta } from '../../../api/getAllData';
import { buildNamedPageMetadata, safeDecodeRouteParam } from '../../../utils/seoMetadata';
import { directoryPageHref, getDirectoryPage, toStaticParams } from '../../route-helpers';

export const dynamicParams = true;

export async function generateStaticParams() {
  const result = await getStaticPaths();
  return toStaticParams(result.paths);
}

type TagRouteProps = {
  params: Promise<{ tag: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: TagRouteProps): Promise<Metadata> {
  const [{ tag }, query, publicMeta] = await Promise.all([params, searchParams, getPublicMeta()]);
  const decodedTag = safeDecodeRouteParam(tag);
  const page = getDirectoryPage(query.page);
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedTag} - 标签`,
    directoryPageHref(`/tag/${encodeURIComponent(decodedTag)}`, page),
  );
}

export default async function TagArchiveRoute({ params, searchParams }: TagRouteProps) {
  const [resolvedParams, query] = await Promise.all([params, searchParams]);
  const page = getDirectoryPage(query.page);
  const { props } = await getStaticProps({ params: resolvedParams, page });
  return <TagArchivePage {...props} />;
}
