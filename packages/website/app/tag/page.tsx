import type { Metadata } from 'next';
import TagPage from '../../page-components/tag';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../components/JsonLdScript';
import { getPublicMeta } from '../../api/getAllData';
import { getTagPageProps } from '../../utils/getPageProps';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
} from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '标签', '/tag');
}

export default async function TagRoute() {
  const [props, nonce] = await Promise.all([
    getTagPageProps(),
    resolveOptionalRequestNonce(),
  ]);
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: '标签',
    pathname: '/tag',
    items: (props.initialPage?.tags || []).map((tag) => ({
      name: tag.name,
      pathname: `/tag/${encodeURIComponent(tag.name)}`,
    })),
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '标签', pathname: '/tag' },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <TagPage {...props} />
    </>
  );
}
