import type { Metadata } from 'next';
import TimeLinePage, { getStaticProps } from '../../page-modules/timeline';
import { getPublicMeta } from '../../api/getAllData';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '时间线', '/timeline');
}

export default async function TimelineRoute() {
  const { props } = await getStaticProps();
  return <TimeLinePage {...props} />;
}
