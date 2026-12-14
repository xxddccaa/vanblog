import type { Metadata } from 'next';
import SeriesListPage from '../../page-components/series';
import { getPublicMeta } from '../../api/getAllData';
import { getSeriesListPageProps } from '../../utils/getPageProps';
import { buildNamedPageMetadata, buildSiteMetadata } from '../../utils/seoMetadata';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  if (publicMeta?.meta?.siteInfo?.privateSite === 'true') {
    return buildSiteMetadata(publicMeta, { noIndex: true });
  }
  return buildNamedPageMetadata(publicMeta, '专栏合集', '/series');
}

export default async function SeriesRoute() {
  const props = await getSeriesListPageProps();
  return <SeriesListPage {...props} />;
}
