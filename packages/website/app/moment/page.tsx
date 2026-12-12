import type { Metadata } from 'next';
import MomentPage from '../../page-components/moment';
import { getPublicMeta } from '../../api/getAllData';
import { getMomentPageProps } from '../../utils/getPageProps';
import { renderMarkdownToHtml } from '../../utils/renderMarkdown';
import { buildNamedPageMetadata } from '../../utils/seoMetadata';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const publicMeta = await getPublicMeta();
  return buildNamedPageMetadata(publicMeta, '动态', '/moment');
}

export default async function MomentRoute() {
  const props = await getMomentPageProps();
  return (
    <MomentPage
      {...props}
      initialMoments={props.initialMoments.map((moment) => ({
        ...moment,
        initialRenderedHtml: renderMarkdownToHtml(
          moment.content,
          props.codeMaxLines,
        ),
      }))}
    />
  );
}
