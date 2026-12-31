import { getProcessor } from 'bytemd';
import type { Article } from '../types/article';
import type { NavItem } from '../components/MarkdownTocBar/dom';
import { extractNavStructureFromTree } from '../components/MarkdownTocBar/tools';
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

const MAX_CACHED_PROCESSORS = 32;
const serverMarkdownProcessorCache = new Map<string, ReturnType<typeof getProcessor>>();

const getServerMarkdownProcessor = (codeMaxLines = 15, summary = false) => {
  const normalizedMaxLines =
    typeof codeMaxLines === 'number' && Number.isFinite(codeMaxLines) ? codeMaxLines : 15;
  const cacheKey = `${normalizedMaxLines}:${summary ? '1' : '0'}`;
  const cached = serverMarkdownProcessorCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const processor = getProcessor({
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
      customCodeBlock(normalizedMaxLines),
      LinkTarget(),
      Heading(summary),
      Img(),
    ],
    remarkRehype: { allowDangerousHtml: true },
    sanitize: configureMarkdownSanitizeSchema,
  });

  if (serverMarkdownProcessorCache.size >= MAX_CACHED_PROCESSORS) {
    const oldestKey = serverMarkdownProcessorCache.keys().next().value;
    if (oldestKey !== undefined) {
      serverMarkdownProcessorCache.delete(oldestKey);
    }
  }
  serverMarkdownProcessorCache.set(cacheKey, processor);

  return processor;
};

export function renderMarkdownToHtml(content: string, codeMaxLines = 15) {
  return String(getServerMarkdownProcessor(codeMaxLines).processSync(content || ''));
}

export function renderMarkdownWithToc(
  content: string,
  codeMaxLines = 15,
): { html: string; tocItems: NavItem[] } {
  const source = content || '';
  if (!source) {
    return { html: '', tocItems: [] };
  }
  const processor = getServerMarkdownProcessor(codeMaxLines);
  const tree = processor.runSync(processor.parse(source), { value: source } as any);
  const tocItems = extractNavStructureFromTree(tree);
  const html = String(processor.stringify(tree as any));
  return { html, tocItems };
}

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
      return {
        ...article,
        content: customSummary,
        summaryHtml: customSummary
          ? `<div class="vb-html-preview-summary"><span class="vb-html-preview-summary-badge">HTML 作品</span><span class="vb-html-preview-summary-text">${escapeHtml(customSummary)}</span></div>`
          : '',
      };
    }
    const content = article.private ? '' : (article.content || '').trim();
    return {
      ...article,
      // Omit duplicate raw Markdown once summaryHtml is rendered to shrink the homepage RSC payload.
      content: '',
      summaryHtml: content ? String(processor.processSync(content)) : '',
    };
  });
}
