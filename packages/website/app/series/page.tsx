import type { Metadata } from 'next';
import SeriesListPage from '../../page-components/series';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../components/JsonLdScript';
import { getPublicMeta } from '../../api/getAllData';
import { getSeriesListPageProps } from '../../utils/getPageProps';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
  buildSiteMetadata,
} from '../../utils/seoMetadata';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  if (publicMeta?.meta?.siteInfo?.privateSite === 'true') {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }
  return buildNamedPageMetadata(publicMeta, '专栏', '/series');
}

export default async function SeriesRoute() {
  const [props, nonce] = await Promise.all([
    getSeriesListPageProps(),
    resolveOptionalRequestNonce(),
  ]);
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: '专栏',
    pathname: '/series',
    items: (props.items || []).map((item) => ({
      name: item.title,
      pathname: `/series/${encodeURIComponent(item.slug)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '专栏', pathname: '/series' },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <SeriesListPage {...props} />
    </>
  );
}
