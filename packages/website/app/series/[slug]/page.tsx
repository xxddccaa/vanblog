import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SeriesDetailPage from '../../../page-components/series-detail';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../../components/JsonLdScript';
import { getPublicMeta } from '../../../api/getAllData';
import { getArticlePath } from '../../../utils/getArticlePath';
import { getSeriesDetailPageProps } from '../../../utils/getPageProps';
import { getStyleThemeDigest } from '../../../utils/shareTheme';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
  buildOgVersionQuery,
  buildSiteMetadata,
  safeDecodeRouteParam,
  sanitizeExplicitCoverImageUrl,
} from '../../../utils/seoMetadata';
import { directoryPageHref, getDirectoryPage } from '../../route-helpers';

export const revalidate = 60;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

type SeriesDetailRouteProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: SeriesDetailRouteProps): Promise<Metadata> {
  const [{ slug }, query, publicMeta] = await Promise.all([params, searchParams, getPublicMeta()]);
  const decodedSlug = safeDecodeRouteParam(slug);
  if (publicMeta?.meta?.siteInfo?.privateSite === 'true') {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }
  const page = getDirectoryPage(query.page);
  const detail = await getSeriesDetailPageProps(decodedSlug, page);
  if (!detail) {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }
  const suffix = page > 1 ? `（第 ${page} 页）` : '';
  const explicitCover = sanitizeExplicitCoverImageUrl(detail.series.coverImage);
  const styleDigest = getStyleThemeDigest(
    publicMeta?.meta?.siteInfo?.styleConfig,
    publicMeta?.meta?.siteInfo?.defaultTheme,
  );
  const ogVersion = buildOgVersionQuery(
    [
      detail.series.slug,
      detail.series.title,
      detail.series.description || '',
      detail.series.publishedCount,
      detail.series.updatedAt || '',
      styleDigest,
    ].join('|'),
  );
  const seriesImage =
    explicitCover || `/og/series/${encodeURIComponent(detail.series.slug)}?v=${ogVersion}`;
  return buildNamedPageMetadata(
    publicMeta,
    `${detail.series.title}${suffix} - 专栏`,
    `/series/${encodeURIComponent(detail.series.slug)}`,
    {
      description: detail.series.description?.trim() || undefined,
      image: seriesImage,
    },
  );
}

export default async function SeriesDetailRoute({ params, searchParams }: SeriesDetailRouteProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const decodedSlug = safeDecodeRouteParam(slug);
  const page = getDirectoryPage(query.page);
  const [props, nonce] = await Promise.all([
    getSeriesDetailPageProps(decodedSlug, page),
    resolveOptionalRequestNonce(),
  ]);
  if (!props) {
    notFound();
  }
  const basePath = `/series/${encodeURIComponent(props.series.slug)}`;
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: `${props.series.title} - 专栏`,
    pathname: directoryPageHref(basePath, page),
    description: props.series.description || undefined,
    items: (props.items || []).map((item) => ({
      name: item.title,
      pathname: `/post/${getArticlePath(item)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '专栏', pathname: '/series' },
    { name: props.series.title, pathname: basePath },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <SeriesDetailPage {...props} />
    </>
  );
}
