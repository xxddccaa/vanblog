import { getProcessor } from 'bytemd';
import type { Article } from '../types/article';
import gfm from '@bytemd/plugin-gfm';
import highlight from '@bytemd/plugin-highlight-ssr';
import math from '@bytemd/plugin-math-ssr';
import { customContainer } from '../components/Markdown/customContainer';
import { customCodeBlock } from '../components/Markdown/codeBlock';
import { Heading } from '../components/Markdown/heading';
import { Img } from '../components/Markdown/img';
import { LinkTarget } from '../components/Markdown/linkTarget';
import { bracketMathPlugin } from '../components/Markdown/bracketMath';
import { extendedSyntaxPlugin } from '../components/Markdown/extendedSyntax';
import rawHTML from '../components/Markdown/rawHTML';
import { htmlPreviewPlugin } from '../components/Markdown/htmlPreview';
import { configureMarkdownSanitizeSchema } from '../components/Markdown/sanitize';
import { stripFencedCodeBlocks } from '../utils/htmlPreviewMeta';

const getServerMarkdownProcessor = (codeMaxLines = 15, summary = false) =>
  getProcessor({
    plugins: [
      rawHTML(),
      gfm(),
      highlight(),
      math({
        katexOptions: {
          strict: false,
          throwOnError: false,
        },
      }),
      bracketMathPlugin(),
      extendedSyntaxPlugin(),
      customContainer(),
      htmlPreviewPlugin({ summary }),
      customCodeBlock(codeMaxLines),
      LinkTarget(),
      Heading(summary),
      Img(),
    ],
    remarkRehype: { allowDangerousHtml: true },
    sanitize: configureMarkdownSanitizeSchema,
  });

export function renderMarkdownToHtml(content: string, codeMaxLines = 15) {
  return String(getServerMarkdownProcessor(codeMaxLines).processSync(content || ''));
}

const HTML_ARTICLE_SUMMARY_TEXT = '单页交互 HTML 作品，点击查看体验';

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function renderHomeArticles(articles: Article[], codeMaxLines?: number) {
  const processor = getServerMarkdownProcessor(codeMaxLines, true);
  return articles.map((article) => {
    if (!article.private && article.contentFormat === 'html') {
      const customSummary =
        typeof article.summary === 'string' ? article.summary.trim() : '';
      const displayText = customSummary || HTML_ARTICLE_SUMMARY_TEXT;
      return {
        ...article,
        content: displayText,
        summaryHtml: `<div class="vb-html-preview-summary"><span class="vb-html-preview-summary-badge">HTML 作品</span><span class="vb-html-preview-summary-text">${escapeHtml(displayText)}</span></div>`,
      };
    }
    const content = article.private ? '' : (article.content || '').trim();
    const safeContent = content
      ? stripFencedCodeBlocks(content, { onlyHtmlPreview: true })
      : '';
    return {
      ...article,
      content: safeContent,
      summaryHtml: content ? String(processor.processSync(content)) : '',
    };
  });
}
