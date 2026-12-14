import MarkdownIt from 'markdown-it';
import { normalizeContentFormat } from 'src/types/content-format';

const MAX_PREVIEW_TITLE_LENGTH = 120;
const markdownParser = new MarkdownIt({ html: true });

export interface HtmlPreviewFenceInfo {
  isHtmlPreview: boolean;
  title: string;
}

/**
 * Parses a Markdown code fence info string and extracts an optional quoted or
 * unquoted title when the fence language is explicitly `html-preview`.
 */
export function parseHtmlPreviewFenceInfo(rawInfo: string): HtmlPreviewFenceInfo {
  const trimmed = String(rawInfo || '').trim();
  const spaceIdx = trimmed.search(/\s/);
  const lang = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
  if (lang.toLowerCase() !== 'html-preview') {
    return { isHtmlPreview: false, title: '' };
  }

  const meta = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
  if (!meta) {
    return { isHtmlPreview: true, title: '' };
  }

  const quotedMatch = meta.match(
    /(?:^|\s)title=("((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/,
  );
  let rawTitle = '';
  if (quotedMatch) {
    rawTitle = quotedMatch[2] ?? quotedMatch[3] ?? '';
  } else {
    const unquotedMatch = meta.match(/(?:^|\s)title=([^\s"']+)(?=\s|$)/);
    if (unquotedMatch) {
      rawTitle = unquotedMatch[1] || '';
    }
  }

  const title = rawTitle.replace(/\\(["'\\])/g, '$1').trim().slice(0, MAX_PREVIEW_TITLE_LENGTH);
  return { isHtmlPreview: true, title };
}

/**
 * Replaces fenced code blocks using markdown-it so CommonMark nesting
 * (blockquotes, list items, tildes, and arbitrary fence lengths) matches rendering.
 */
export function stripFencedBlocksWithMarkdownIt(
  markdown: string,
  options?: { onlyHtmlPreview?: boolean; keepPreviewTitle?: boolean },
): string {
  const onlyHtmlPreview = Boolean(options?.onlyHtmlPreview);
  const keepPreviewTitle = Boolean(options?.keepPreviewTitle);
  const source = String(markdown || '');
  if (!source) {
    return '';
  }
  if (onlyHtmlPreview) {
    if (!source.toLowerCase().includes('html-preview')) {
      return source;
    }
  } else if (!source.includes('```') && !source.includes('~~~')) {
    return source;
  }

  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const tokens = markdownParser.parse(normalized, {});
  const replacements = new Map<number, { endLine: number; lines: string[] }>();

  for (const token of tokens) {
    if (token.type !== 'fence' || !Array.isArray(token.map) || token.map.length !== 2) {
      continue;
    }
    const [startLine, endLine] = token.map;
    if (startLine < 0 || endLine <= startLine || startLine >= lines.length) {
      continue;
    }

    const info = parseHtmlPreviewFenceInfo(token.info || '');
    if (onlyHtmlPreview && !info.isHtmlPreview) {
      continue;
    }

    const replacementLines: string[] = [];
    if (info.isHtmlPreview && keepPreviewTitle && info.title) {
      const prefixMatch = lines[startLine].match(/^((?:\s{0,3}>\s?)+)/);
      const quotePrefix = prefixMatch ? prefixMatch[1] : '';
      replacementLines.push(`${quotePrefix}${info.title}`);
    }

    replacements.set(startLine, { endLine, lines: replacementLines });
  }

  if (replacements.size === 0) {
    return source;
  }

  const output: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const replacement = replacements.get(i);
    if (replacement) {
      output.push(...replacement.lines);
      i = replacement.endLine - 1;
      continue;
    }
    output.push(lines[i]);
  }

  return output.join('\n');
}

/**
 * Produces searchable body text for PG full-text, trigram, and fallback matchers:
 * returns empty string for `contentFormat === 'html'` and strips `html-preview`
 * code block sources (retaining optional titles) from Markdown content.
 */
export function extractSearchableMarkdownContent(
  content: unknown,
  contentFormat: unknown,
): string {
  if (normalizeContentFormat(contentFormat) === 'html') {
    return '';
  }
  const source = String(content || '');
  if (!source) {
    return '';
  }
  return stripFencedBlocksWithMarkdownIt(source, {
    onlyHtmlPreview: true,
    keepPreviewTitle: true,
  });
}
