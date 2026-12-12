import type { Metadata } from 'next';
import TagPage from '../../page-components/tag';
import { getPublicMeta } from '../../api/getAllData';
import { getTagPageProps } from '../../utils/getPageProps';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '标签', '/tag');
}

export default async function TagRoute() {
  const props = await getTagPageProps();
  return <TagPage {...props} />;
}
