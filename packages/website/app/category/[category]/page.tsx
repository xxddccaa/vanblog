import type { Metadata } from 'next';
import CategoryArchivePage, { getStaticPaths, getStaticProps } from '../../../page-modules/category/[category]';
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

type CategoryRouteProps = {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: CategoryRouteProps): Promise<Metadata> {
  const [{ category }, query, publicMeta] = await Promise.all([params, searchParams, getPublicMeta()]);
  const decodedCategory = safeDecodeRouteParam(category);
  const page = getDirectoryPage(query.page);
  return buildNamedPageMetadata(
    publicMeta,
    `${decodedCategory} - 分类`,
    directoryPageHref(`/category/${encodeURIComponent(decodedCategory)}`, page),
  );
}

export default async function CategoryArchiveRoute({ params, searchParams }: CategoryRouteProps) {
  const [resolvedParams, query] = await Promise.all([params, searchParams]);
  const page = getDirectoryPage(query.page);
  const [{ props }, nonce] = await Promise.all([
    getStaticProps({ params: resolvedParams, page }),
    resolveOptionalRequestNonce(),
  ]);
  const basePath = `/category/${encodeURIComponent(props.category)}`;
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: `${props.category} - 分类`,
    pathname: directoryPageHref(basePath, page),
    items: (props.articles || []).map((article) => ({
      name: article.title,
      pathname: `/post/${getArticlePath(article)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '分类', pathname: '/category' },
    { name: props.category, pathname: basePath },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <CategoryArchivePage {...props} />
    </>
  );
}
