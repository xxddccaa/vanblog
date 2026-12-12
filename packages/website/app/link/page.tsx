import type { Metadata } from 'next';
import LinkPage from '../../page-components/link';
import { getPublicMeta } from '../../api/getAllData';
import { getLinkPageProps } from '../../utils/getPageProps';
import { renderMarkdownToHtml } from '../../utils/renderMarkdown';
import { buildLinkRequirementMarkdown } from '../../utils/linkRequirement';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '友链', '/link');
}

export default async function LinkRoute() {
  const props = await getLinkPageProps();
  const logo =
    props.layoutProps.logo || props.authorCardProps.logo || '/logo.svg';
  return (
    <LinkPage
      {...props}
      initialRenderedHtml={renderMarkdownToHtml(
        buildLinkRequirementMarkdown({
          siteName: props.layoutProps.siteName,
          description: props.layoutProps.description,
          logo,
        }),
        props.layoutProps.codeMaxLines,
      )}
    />
  );
}
