import { getProcessor } from 'bytemd';
import { visit } from 'unist-util-visit';
import { clampSandboxHeight } from './htmlSandbox';

export const HTML_PREVIEW_LANGUAGE = 'html-preview';
const MAX_TITLE_LENGTH = 120;

export interface HtmlPreviewMeta {
  title?: string;
  height?: number;
}

/**
 * Checks strictly for the explicit html-preview fence language so standard
 * html fenced code blocks always stay syntax-highlighted code snippets.
 */
export function isHtmlPreviewLanguage(lang?: string | null): boolean {
  return typeof lang === 'string' && lang.trim().toLowerCase() === HTML_PREVIEW_LANGUAGE;
}

function unescapeMetaQuotes(raw: string): string {
  return raw.replace(/\\(["'\\])/g, '$1');
}

/**
 * Extracts optional title and clamped height metadata from a Markdown fence
 * info string such as `title="Demo" height=420`.
 */
export function parseHtmlPreviewMeta(meta?: string | null): HtmlPreviewMeta {
  const source = typeof meta === 'string' ? meta.trim() : '';
  if (!source) {
    return {};
  }

  const result: HtmlPreviewMeta = {};

  const quotedTitleMatch = source.match(
    /(?:^|\s)title=("((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/,
  );
  let rawTitle = '';
  if (quotedTitleMatch) {
    rawTitle = quotedTitleMatch[2] ?? quotedTitleMatch[3] ?? '';
  } else {
    const unquotedTitleMatch = source.match(/(?:^|\s)title=([^\s"']+)(?=\s|$)/);
    if (unquotedTitleMatch) {
      rawTitle = unquotedTitleMatch[1] || '';
    }
  }

  const normalizedTitle = unescapeMetaQuotes(rawTitle).trim();
  if (normalizedTitle) {
    result.title = normalizedTitle.slice(0, MAX_TITLE_LENGTH);
  }

  const heightMatch = source.match(/(?:^|\s)height=(?:"(\d+)"|'(\d+)'|(\d+))(?=\s|$)/);
  if (heightMatch) {
    const digits = heightMatch[1] ?? heightMatch[2] ?? heightMatch[3] ?? '';
    const parsedHeight = Number.parseInt(digits, 10);
    if (Number.isFinite(parsedHeight) && parsedHeight > 0) {
      result.height = clampSandboxHeight(parsedHeight);
    }
  }

  return result;
}

export function buildHtmlPreviewPlaceholderText(title?: string): string {
  const normalized = typeof title === 'string' ? title.trim() : '';
  return normalized ? `交互式 HTML 演示：${normalized}` : '交互式 HTML 演示';
}

/**
 * Replaces fenced code blocks using the CommonMark/remark AST so blockquote
 * and list-nested fences (both backtick and tilde) match the Markdown renderer.
 */
export function stripFencedCodeBlocks(
  content: string,
  options?: { onlyHtmlPreview?: boolean; keepPreviewTitle?: boolean },
): string {
  const onlyHtmlPreview = Boolean(options?.onlyHtmlPreview);
  const keepPreviewTitle = options?.keepPreviewTitle !== false;
  const normalized = String(content || '').replace(/\r\n?/g, '\n');
  if (!normalized) {
    return '';
  }

  const tree = getProcessor({}).parse(normalized);
  const replacements: Array<{ start: number; end: number; value: string }> = [];

  visit(tree, 'code', (node: any) => {
    const start = node?.position?.start?.offset;
    const end = node?.position?.end?.offset;
    if (typeof start !== 'number' || typeof end !== 'number' || end < start) {
      return;
    }

    const slice = normalized.slice(start, end);
    const isFenced = /^(`{3,}|~{3,})/.test(slice);
    if (!isFenced) {
      return;
    }

    const isHtmlPreview = isHtmlPreviewLanguage(node?.lang);
    if (onlyHtmlPreview && !isHtmlPreview) {
      return;
    }

    let value = '';
    if (isHtmlPreview && keepPreviewTitle) {
      const parsed = parseHtmlPreviewMeta(node?.meta);
      if (parsed.title || onlyHtmlPreview) {
        value = `[${buildHtmlPreviewPlaceholderText(parsed.title)}]`;
      }
    }

    replacements.push({ start, end, value });
  });

  if (replacements.length === 0) {
    return normalized;
  }

  replacements.sort((a, b) => b.start - a.start);
  let result = normalized;
  for (const item of replacements) {
    result = `${result.slice(0, item.start)}${item.value}${result.slice(item.end)}`;
  }
  return result;
}
