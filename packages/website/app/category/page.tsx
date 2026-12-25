import type { Metadata } from 'next';
import CategoryPage, { getStaticProps } from '../../page-modules/category';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../components/JsonLdScript';
import { getPublicMeta } from '../../api/getAllData';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
} from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '分类', '/category');
}

export default async function CategoryRoute() {
  const [{ props }, nonce] = await Promise.all([
    getStaticProps(),
    resolveOptionalRequestNonce(),
  ]);
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: '分类',
    pathname: '/category',
    items: (props.summaries || []).map((summary) => ({
      name: summary.name,
      pathname: `/category/${encodeURIComponent(summary.name)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '分类', pathname: '/category' },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <CategoryPage {...props} />
    </>
  );
}
