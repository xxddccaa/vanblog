import type { Metadata } from 'next';
import CategoryPage, { getStaticProps } from '../../page-modules/category';
import { getPublicMeta } from '../../api/getAllData';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '分类', '/category');
}

export default async function CategoryRoute() {
  const { props } = await getStaticProps();
  return <CategoryPage {...props} />;
}
