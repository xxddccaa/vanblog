import type { Metadata } from 'next';
import TagArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/tag/[tag]';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../../components/JsonLdScript';
import { getPublicMeta } from '../../../api/getAllData';
import { getArticlePath } from '../../../utils/getArticlePath';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
  safeDecodeRouteParam,
} from '../../../utils/seoMetadata';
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
  const [{ props }, nonce] = await Promise.all([
    getStaticProps({ params: resolvedParams, page }),
    resolveOptionalRequestNonce(),
  ]);
  const basePath = `/tag/${encodeURIComponent(props.tag)}`;
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: `${props.tag} - 标签`,
    pathname: directoryPageHref(basePath, page),
    items: (props.articles || []).map((article) => ({
      name: article.title,
      pathname: `/post/${getArticlePath(article)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '标签', pathname: '/tag' },
    { name: props.tag, pathname: basePath },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <TagArchivePage {...props} />
    </>
  );
}
