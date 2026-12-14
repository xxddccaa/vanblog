import type { Metadata } from 'next';
import ThemePreviewClient from './ThemePreviewClient';
import { PREVIEW_ARTICLE_MARKDOWN, PREVIEW_FIXTURE_POSTS } from './fixtures';
import { renderHomeArticles, renderMarkdownToHtml } from '../../../utils/renderMarkdown';
import '../../../styles/toc.css';

// The preview renders unsaved drafts, so it must never be cached or indexed.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Style preview',
  robots: { index: false, follow: false },
};

export default function ThemePreviewPage() {
  return (
    <ThemePreviewClient
      articleHtml={renderMarkdownToHtml(PREVIEW_ARTICLE_MARKDOWN, 8)}
      articles={renderHomeArticles(PREVIEW_FIXTURE_POSTS, 8)}
    />
  );
}
