import { getArticleById } from '@/services/van-blog/api';
import { setMermaidSvg } from '@vanblog/markdown-plugins/mermaid-theme';
import { message } from 'antd';
import DOMPurify from 'dompurify';
import 'katex/dist/katex.css';
import '../../style/code-dark.css';
import '../../style/code-light.css';
import '../../style/github-markdown.css';
import {
  enqueueMermaidRender,
  getMermaidConfig,
  type MermaidThemeMode,
} from '../Editor/mermaidTheme';

const PRINT_STYLES = `
html, body { height: auto !important; overflow: visible !important; }
@media print {
  html, body { height: auto !important; overflow: visible !important; }
  body { margin: 0; padding: 20mm; }
  .markdown-body { max-width: 100%; padding: 0; }
  .vb-diagram-container, .bytemd-mermaid { break-inside: avoid; }
  .markdown-body .bytemd-mermaid > svg { min-width: 0; }
  .code-block-wrapper { break-inside: avoid; }
  pre { white-space: pre-wrap; word-break: break-all; }
  .vb-mermaid-toolbar, .vb-diagram-toolbar { display: none !important; }
}
* { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
`;

const EXPORT_SANITIZE_CONFIG = {
  // Block <style> elements to prevent CSS injection while preserving inline style attributes needed by KaTeX.
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'foreignObject'],
};

let exportMermaidSeq = 0;

export function sanitizeExportHtml(html: string): string {
  return DOMPurify.sanitize(html || '', EXPORT_SANITIZE_CONFIG);
}

function resolveSameOriginStylesheetHref(rawHref: string): string | null {
  if (!rawHref) {
    return null;
  }

  try {
    const resolved = new URL(rawHref, window.location.href);
    if (
      (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
      resolved.origin === window.location.origin
    ) {
      return resolved.href;
    }
  } catch (error) {
    console.warn('Skipped invalid stylesheet href during export:', error);
  }

  return null;
}

function rewriteRootRelativeCssUrls(cssText: string): string {
  const origin = window.location?.origin;
  if (!origin || origin === 'null') {
    return cssText;
  }
  // about:blank documents cannot resolve root-relative url(/...) assets without an explicit origin.
  return cssText.replace(/url\(\s*(['"]?)(\/(?!\/)[^)'"]+)\1\s*\)/gi, `url($1${origin}$2$1)`);
}

export function collectLocalStylesheetMarkup(): string {
  const chunks: string[] = [];
  const seenHrefs = new Set<string>();

  document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((link) => {
    const href = resolveSameOriginStylesheetHref(link.getAttribute('href') || link.href);
    if (!href || seenHrefs.has(href)) {
      return;
    }
    seenHrefs.add(href);
    chunks.push(`<link rel="stylesheet" href="${escapeHtml(href)}">`);
  });

  document.querySelectorAll<HTMLStyleElement>('style').forEach((styleEl) => {
    const rawCss = styleEl.textContent?.trim();
    if (!rawCss) {
      return;
    }
    const safeCss = rewriteRootRelativeCssUrls(rawCss).replace(/<\/style/gi, '<\\/style');
    chunks.push(`<style>${safeCss}</style>`);
  });

  return chunks.join('\n  ');
}

export async function renderExportMermaidBlocks(
  sanitizedHtml: string,
  themeMode: MermaidThemeMode,
): Promise<string> {
  if (!sanitizedHtml.includes('language-mermaid')) {
    return sanitizedHtml;
  }

  const container = document.createElement('div');
  container.innerHTML = sanitizedHtml;

  const blocks = Array.from(container.querySelectorAll<HTMLElement>('pre > code.language-mermaid'));
  if (blocks.length === 0) {
    return sanitizedHtml;
  }

  // Render Mermaid in the opener context using the locally bundled package so the popup needs no scripts.
  await enqueueMermaidRender(async () => {
    const { default: mermaid } = await import('mermaid');
    const config = getMermaidConfig(themeMode);
    mermaid.initialize(config);

    for (const block of blocks) {
      const pre = block.parentElement;
      const source = block.textContent?.trim();
      if (!pre || !source) {
        continue;
      }

      try {
        const { svg } = await mermaid.render(
          `vb-export-mermaid-${Date.now()}-${exportMermaidSeq++}`,
          source,
        );
        const wrapper = document.createElement('div');
        wrapper.className = 'bytemd-mermaid';
        setMermaidSvg(wrapper, svg, themeMode, config);
        pre.replaceWith(wrapper);
      } catch (error) {
        console.warn('Mermaid render failed during export:', error);
      }
    }
  });

  return container.innerHTML;
}

export function buildExportDocumentHtml(options: {
  title: string;
  themeMode: MermaidThemeMode;
  bodyHtml: string;
  stylesheetMarkup?: string;
}): string {
  const safeTitle = escapeHtml(options.title);
  const safeBodyHtml = sanitizeExportHtml(options.bodyHtml);
  const stylesBlock = options.stylesheetMarkup ? `\n  ${options.stylesheetMarkup}` : '';

  return `<!DOCTYPE html>
<html class="${options.themeMode}">
<head>
  <meta charset="utf-8">
  <title>${safeTitle} - PDF Export</title>${stylesBlock}
  <style>${PRINT_STYLES}</style>
</head>
<body data-theme="${options.themeMode}">
  <div class="markdown-body" id="article-content">
    <h1>${safeTitle}</h1>
    <div id="md-render-target">${safeBodyHtml}</div>
  </div>
</body>
</html>`;
}

export async function exportArticlePdf(articleId: number) {
  try {
    const { data: article } = await getArticleById(articleId);
    if (!article) {
      message.error('文章不存在');
      return;
    }

    const title = article.title || '文章';
    const content = article.content || '';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      message.error('无法打开新窗口，请检查浏览器弹窗设置');
      return;
    }

    const themeMode: MermaidThemeMode = document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';

    const { renderMarkdownForExport } = await import('./renderForExport');
    const sanitizedHtml = sanitizeExportHtml(renderMarkdownForExport(content));
    const renderedBodyHtml = await renderExportMermaidBlocks(sanitizedHtml, themeMode);
    const stylesheetMarkup = collectLocalStylesheetMarkup();
    const documentHtml = buildExportDocumentHtml({
      title,
      themeMode,
      bodyHtml: renderedBodyHtml,
      stylesheetMarkup,
    });

    printWindow.document.open?.();
    printWindow.document.write(documentHtml);
    printWindow.document.close?.();

    window.setTimeout(() => {
      if (!printWindow.closed) {
        printWindow.focus?.();
        printWindow.print?.();
      }
    }, 500);
  } catch (error) {
    message.error('导出失败: ' + (error as Error).message);
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
