import type { Metadata } from 'next';
import NavPage from '../../page-components/nav';
import { getPublicMeta } from '../../api/getAllData';
import { getNavPageProps } from '../../utils/getPageProps';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '导航', '/nav');
}

export default async function NavRoute() {
  const props = await getNavPageProps();
  return <NavPage {...props} />;
}
