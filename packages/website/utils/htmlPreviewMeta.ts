import { getProcessor } from 'bytemd';
import {
  HTML_PREVIEW_LANGUAGE,
  buildHtmlPreviewPlaceholderText,
  extractRawFenceMeta,
  isHtmlPreviewLanguage,
  parseHtmlPreviewMeta as parseSharedHtmlPreviewMeta,
  stripFencedCodeBlocks as stripSharedFencedCodeBlocks,
  type HtmlPreviewMeta,
} from '@vanblog/markdown-plugins/html-preview-meta';

const parseMarkdown = (markdown: string) => getProcessor({}).parse(markdown);

export {
  HTML_PREVIEW_LANGUAGE,
  buildHtmlPreviewPlaceholderText,
  extractRawFenceMeta,
  isHtmlPreviewLanguage,
  type HtmlPreviewMeta,
};

export function parseHtmlPreviewMeta(meta?: string | null): HtmlPreviewMeta {
  return parseSharedHtmlPreviewMeta(meta, { parseMarkdown });
}

export function stripFencedCodeBlocks(
  content: string,
  options?: { onlyHtmlPreview?: boolean; keepPreviewTitle?: boolean },
): string {
  return stripSharedFencedCodeBlocks(content, { ...options, parseMarkdown });
}
