import type { Metadata } from 'next';
import AboutPage, { getStaticProps } from '../../../page-modules/about';
import JsonLdScripts, { resolveOptionalRequestNonce } from '../../../components/JsonLdScript';
import { getPublicMeta } from '../../../api/getAllData';
import {
  buildBreadcrumbJsonLd,
  buildNamedPageMetadata,
  buildProfilePageJsonLd,
} from '../../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '关于', '/about');
}

export default async function AboutRoute() {
  const [{ props }, nonce] = await Promise.all([
    getStaticProps(),
    resolveOptionalRequestNonce(),
  ]);
  const siteContext = {
    layoutProps: props.layoutProps,
    authorCardProps: props.authorCardProps,
  };
  const profileJsonLd = buildProfilePageJsonLd(siteContext, {
    pathname: '/about',
    dateModified: props.about?.updatedAt || undefined,
  });
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteContext, [
    { name: '首页', pathname: '/' },
    { name: '关于', pathname: '/about' },
  ]);
  return (
    <>
      <JsonLdScripts payloads={[profileJsonLd, breadcrumbJsonLd]} nonce={nonce} />
      <AboutPage {...props} />
    </>
  );
}
