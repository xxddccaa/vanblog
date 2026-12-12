import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Home, { getStaticProps } from '../page-modules/index';
import { getPublicMeta } from '../api/getAllData';
import {
  buildSiteMetadata,
  buildWebsiteJsonLd,
  serializeJsonLd,
} from '../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildSiteMetadata(publicMeta, { pathname: '/' });
}

export default async function HomePage() {
  const [{ props }, publicMeta, requestHeaders] = await Promise.all([
    getStaticProps(),
    getPublicMeta(),
    headers(),
  ]);
  const jsonLd = buildWebsiteJsonLd(publicMeta);
  const nonce = requestHeaders.get('x-nonce') || '';

  return (
    <>
      {jsonLd ? (
        <script
          type="application/ld+json"
          nonce={nonce || undefined}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      ) : null}
      <Home {...props} />
    </>
  );
}
