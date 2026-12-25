import type { Metadata } from 'next';
import ArchivePage, { getStaticProps } from '../../page-modules/archive';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../components/JsonLdScript';
import { getPublicMeta } from '../../api/getAllData';
import {
  buildBreadcrumbJsonLd,
  buildCollectionPageJsonLd,
  buildNamedPageMetadata,
} from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '归档', '/archive');
}

export default async function ArchiveRoute() {
  const [{ props }, nonce] = await Promise.all([
    getStaticProps(),
    resolveOptionalRequestNonce(),
  ]);
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const collectionJsonLd = buildCollectionPageJsonLd(siteContext, {
    name: '归档',
    pathname: '/archive',
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '归档', pathname: '/archive' },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[collectionJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <ArchivePage {...props} />
    </>
  );
}
