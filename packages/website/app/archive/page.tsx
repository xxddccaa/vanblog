import type { Metadata } from 'next';
import ArchivePage, { getStaticProps } from '../../page-modules/archive';
import { getPublicMeta } from '../../api/getAllData';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '归档', '/archive');
}

export default async function ArchiveRoute() {
  const { props } = await getStaticProps();
  return <ArchivePage {...props} />;
}
