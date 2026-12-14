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
 * Strips fenced code blocks line-by-line without regex backtracking.
 * When onlyHtmlPreview is true, regular code blocks stay intact while
 * html-preview blocks are replaced with a static placeholder string.
 */
export function stripFencedCodeBlocks(
  content: string,
  options?: { onlyHtmlPreview?: boolean },
): string {
  const onlyHtmlPreview = Boolean(options?.onlyHtmlPreview);
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const output: string[] = [];
  let activeFence: { markerChar: '`' | '~'; markerLength: number; strip: boolean } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!activeFence) {
      const openMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const markerChar = marker[0] as '`' | '~';
        const rest = (openMatch[2] || '').trim();
        if (markerChar === '`' && rest.includes('`')) {
          output.push(line);
          continue;
        }
        const spaceIdx = rest.search(/\s/);
        const lang = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
        const meta = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1);
        const isHtmlPreview = isHtmlPreviewLanguage(lang);
        const strip = isHtmlPreview || !onlyHtmlPreview;
        activeFence = {
          markerChar,
          markerLength: marker.length,
          strip,
        };
        if (isHtmlPreview) {
          const parsed = parseHtmlPreviewMeta(meta);
          if (parsed.title || onlyHtmlPreview) {
            output.push(`[${buildHtmlPreviewPlaceholderText(parsed.title)}]`);
          }
        } else if (!strip) {
          output.push(line);
        }
        continue;
      }
      output.push(line);
      continue;
    }

    const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
    const closed = Boolean(
      closeMatch &&
        closeMatch[1][0] === activeFence.markerChar &&
        closeMatch[1].length >= activeFence.markerLength,
    );
    if (!activeFence.strip) {
      output.push(line);
    }
    if (closed) {
      activeFence = null;
    }
  }

  return output.join('\n');
}
