import type { Metadata } from 'next';
import AboutPage, { getStaticProps } from '../../../page-modules/about';
import { getPublicMeta } from '../../../api/getAllData';
import { buildNamedPageMetadata } from '../../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '关于', '/about');
}

export default async function AboutRoute() {
  const { props } = await getStaticProps();
  return <AboutPage {...props} />;
}
