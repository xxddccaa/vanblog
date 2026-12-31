import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import PostPage from '../../../../page-components/post/[id]';
import { getPublicMeta } from '../../../../api/getAllData';
import {
  getArticleFragmentsByIdOrPathname,
  getArticleNavByIdOrPathname,
  getArticlesByOption,
} from '../../../../api/getArticles';
import { getPublicArticleSeriesNav } from '../../../../api/series';
import { getArticlePath } from '../../../../utils/getArticlePath';
import { getPostPagesProps } from '../../../../utils/getPageProps';
import { hasToc } from '../../../../utils/hasToc';
import { renderMarkdownWithToc } from '../../../../utils/renderMarkdown';
import {
  buildArticleJsonLd,
  buildPostMetadata,
  serializeJsonLd,
  stripMarkdownToPlainText,
} from '../../../../utils/seoMetadata';
import { countWords } from '../../../../utils/wordCount';

export const dynamicParams = true;

const loadPostRouteData = cache(async (id: string) => {
  const [publicMeta, props] = await Promise.all([
    getPublicMeta(),
    getPostPagesProps(id),
  ]);
  return { publicMeta, props };
});

export async function generateStaticParams() {
  const data = await getArticlesByOption({
    page: 1,
    pageSize: 100,
    toListView: true,
    sortCreatedAt: 'desc',
  });
  return data.articles.map((article) => ({ id: String(getArticlePath(article)) }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const resolvedParams = await params;
  const { publicMeta, props } = await loadPostRouteData(resolvedParams.id);
  return buildPostMetadata(publicMeta, props.article);
}

export default async function PostRoute({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  const [{ publicMeta, props }, requestHeaders] = await Promise.all([
    loadPostRouteData(resolvedParams.id),
    headers(),
  ]);
  if (!props.article) {
    notFound();
  }
  const jsonLd = buildArticleJsonLd(publicMeta, props.article);
  const nonce = requestHeaders.get('x-nonce') || '';
  const isPublicMarkdownArticle =
    !props.article.private && props.article.contentFormat !== 'html';
  const rawContent = props.article.content || '';
  const markdownSource = isPublicMarkdownArticle
    ? rawContent.replace('<!-- more -->', '')
    : '';
  const rendered = isPublicMarkdownArticle
    ? renderMarkdownWithToc(markdownSource, props.layoutProps.codeMaxLines)
    : null;
  const initialRenderedHtml = rendered?.html ?? '';
  // Match baseline TOC visibility (hasToc) while deriving TOC entries from the single SSR AST pass.
  const initialHasToc = isPublicMarkdownArticle ? hasToc(rawContent) : undefined;
  const initialTocItems = isPublicMarkdownArticle
    ? initialHasToc
      ? rendered?.tocItems ?? []
      : []
    : undefined;
  const initialWordStats = isPublicMarkdownArticle
    ? countWords(markdownSource)
    : undefined;
  const articlePath = String(getArticlePath(props.article));
  const [initialNav, initialFragments, initialSeriesNav] = !props.article.private
    ? await Promise.all([
        getArticleNavByIdOrPathname(articlePath),
        getArticleFragmentsByIdOrPathname(articlePath, 4, { serverSide: true }),
        props.article.id ? getPublicArticleSeriesNav(props.article.id) : Promise.resolve([]),
      ])
    : [undefined, undefined, undefined];
  // Compute summary from raw content so `<!-- more -->` still separates adjacent words as in RichPostCard.
  const initialShareSummary = isPublicMarkdownArticle
    ? String(props.article.summary || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 140) || stripMarkdownToPlainText(rawContent, 140)
    : undefined;
  // Drop raw Markdown once SSR HTML and derived client metadata are built to shrink RSC flight payload.
  const clientArticle =
    isPublicMarkdownArticle && initialRenderedHtml
      ? { ...props.article, content: '' }
      : props.article;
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
      <PostPage
        {...props}
        article={clientArticle}
        initialRenderedHtml={initialRenderedHtml}
        initialHasToc={initialHasToc}
        initialTocItems={initialTocItems}
        initialWordStats={initialWordStats}
        initialShareSummary={initialShareSummary}
        initialNav={initialNav}
        initialFragments={initialFragments}
        initialSeriesNav={initialSeriesNav}
      />
    </>
  );
}
