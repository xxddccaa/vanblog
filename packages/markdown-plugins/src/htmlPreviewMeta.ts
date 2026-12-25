import { visitTree } from './unist.js';

export type MarkdownParser = (markdown: string) => any;

export const HTML_PREVIEW_LANGUAGE = 'html-preview';
export const HTML_SANDBOX_HOST_PATH = '/sandbox/html-host';
export const HTML_SANDBOX_MIN_HEIGHT = 180;
export const HTML_SANDBOX_MAX_HEIGHT = 2400;

const MAX_TITLE_LENGTH = 120;

export type SandboxThemeMode = 'light' | 'dark';
export type SandboxDarkAdaptMode = 'auto' | 'base' | 'invert' | 'off';

export interface SandboxThemeTokens {
  bg?: string;
  surface?: string;
  ink?: string;
  border?: string;
}

export interface HtmlPreviewMeta {
  title?: string;
  height?: number;
  dark?: SandboxDarkAdaptMode;
}

export function normalizeSandboxTheme(theme: unknown): SandboxThemeMode {
  return theme === 'dark' ? 'dark' : 'light';
}

export function normalizeSandboxDarkAdapt(mode: unknown): SandboxDarkAdaptMode {
  if (mode === 'auto' || mode === 'base' || mode === 'invert' || mode === 'off') {
    return mode;
  }
  return 'auto';
}

export function clampSandboxHeight(height: number): number {
  if (!Number.isFinite(height)) {
    return HTML_SANDBOX_MIN_HEIGHT;
  }
  return Math.min(HTML_SANDBOX_MAX_HEIGHT, Math.max(HTML_SANDBOX_MIN_HEIGHT, Math.ceil(height)));
}

/**
 * Checks strictly for the explicit html-preview fence language so standard
 * html fenced code blocks always stay syntax-highlighted code snippets.
 */
export function isHtmlPreviewLanguage(lang?: string | null): boolean {
  return typeof lang === 'string' && lang.trim().toLowerCase() === HTML_PREVIEW_LANGUAGE;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  trade: '™',
  rarr: '→',
  larr: '←',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  mdash: '—',
  ndash: '–',
  hellip: '…',
};

function decodeFallbackFenceTitle(raw: string): string {
  const clean = raw.replace(/[\r\n]/g, ' ');
  return clean.replace(
    /\\([!-/:-@[-`{-~])|&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]+);/g,
    (match, escapedPunctuation: string | undefined, entity: string | undefined) => {
      if (escapedPunctuation !== undefined) {
        return escapedPunctuation;
      }
      if (!entity) {
        return match;
      }
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const codePoint = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (entity.startsWith('#')) {
        const codePoint = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity)
        ? NAMED_ENTITIES[entity]
        : match;
    },
  );
}

function decodeFenceTitle(raw: string, parseMarkdown?: MarkdownParser): string {
  const clean = raw.replace(/[\r\n]/g, ' ');
  if (!parseMarkdown) {
    return decodeFallbackFenceTitle(clean);
  }
  const fence = clean.includes('`')
    ? '~'.repeat(Math.max(3, ...(clean.match(/~+/g) || []).map((m) => m.length + 1)))
    : '```';
  const tree = parseMarkdown(`${fence}x ${clean}\n${fence}`);
  const codeNode = tree?.children?.[0];
  return typeof codeNode?.meta === 'string' ? codeNode.meta : clean;
}

export function extractRawFenceMeta(rawSource: unknown, node: any): string {
  const fallback = typeof node?.meta === 'string' ? node.meta : '';
  const startOffset = node?.position?.start?.offset;
  if (typeof startOffset !== 'number' || startOffset < 0) {
    return fallback;
  }
  const input = typeof rawSource === 'string' ? rawSource : String(rawSource || '');
  // Remark strips a leading UTF-8 BOM before computing AST offsets.
  const raw = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (!raw || startOffset >= raw.length) {
    return fallback;
  }
  let lineEnd = raw.length;
  const nl = raw.indexOf('\n', startOffset);
  const cr = raw.indexOf('\r', startOffset);
  if (nl !== -1 && nl < lineEnd) lineEnd = nl;
  if (cr !== -1 && cr < lineEnd) lineEnd = cr;
  const openingLine = raw.slice(startOffset, lineEnd);
  const match = openingLine.match(/^(?:`{3,}|~{3,})[ \t]*[^\s`~]+[ \t]*(.*)$/);
  return match ? match[1].trim() : fallback;
}

function parseFenceAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const len = source.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(source[i])) i += 1;
    if (i >= len) break;

    const keyStart = i;
    while (i < len && /[A-Za-z0-9_-]/.test(source[i])) i += 1;
    const key = source.slice(keyStart, i).toLowerCase();

    if (!key || source[i] !== '=') {
      while (i < len && !/\s/.test(source[i])) {
        if (source[i] === '"' || source[i] === "'") {
          const q = source[i++];
          while (i < len && source[i] !== q) {
            if (source[i] === '\\' && i + 1 < len) i += 2;
            else i += 1;
          }
        }
        i += 1;
      }
      continue;
    }

    i += 1;
    let value = '';
    if (source[i] === '"' || source[i] === "'") {
      const q = source[i++];
      const valStart = i;
      let closed = false;
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (source[i] === q) {
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        break;
      }
      value = source.slice(valStart, i);
      i += 1;
      // Reject trailing non-whitespace attached directly to a closing quote (e.g. dark="off"foo).
      if (i < len && !/\s/.test(source[i])) {
        while (i < len && !/\s/.test(source[i])) i += 1;
        continue;
      }
    } else {
      const valStart = i;
      while (i < len && !/\s/.test(source[i])) i += 1;
      value = source.slice(valStart, i);
      if (value.includes('"') || value.includes("'")) {
        continue;
      }
    }

    attrs[key] = value;
  }

  return attrs;
}

/**
 * Extracts optional title, clamped height, and dark adaptation metadata from a
 * Markdown fence info string such as `title="Demo" height=420 dark=auto`.
 */
export function parseHtmlPreviewMeta(
  meta?: string | null,
  options?: { parseMarkdown?: MarkdownParser },
): HtmlPreviewMeta {
  const source = typeof meta === 'string' ? meta.trim() : '';
  if (!source) {
    return {};
  }

  const result: HtmlPreviewMeta = {};
  const attrs = parseFenceAttributes(source);

  if (attrs.title) {
    const normalizedTitle = decodeFenceTitle(attrs.title, options?.parseMarkdown).trim();
    if (normalizedTitle) {
      result.title = normalizedTitle.slice(0, MAX_TITLE_LENGTH);
    }
  }

  if (attrs.height && /^\d+$/.test(attrs.height)) {
    const parsedHeight = Number.parseInt(attrs.height, 10);
    if (Number.isFinite(parsedHeight) && parsedHeight > 0) {
      result.height = clampSandboxHeight(parsedHeight);
    }
  }

  if (attrs.dark) {
    const candidate = attrs.dark.trim().toLowerCase();
    if (
      candidate === 'auto' ||
      candidate === 'base' ||
      candidate === 'invert' ||
      candidate === 'off'
    ) {
      result.dark = candidate;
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
  options?: {
    onlyHtmlPreview?: boolean;
    keepPreviewTitle?: boolean;
    parseMarkdown?: MarkdownParser;
  },
): string {
  const onlyHtmlPreview = Boolean(options?.onlyHtmlPreview);
  const keepPreviewTitle = options?.keepPreviewTitle !== false;
  const normalizedInput = String(content || '').replace(/\r\n?/g, '\n');
  const normalized =
    normalizedInput.charCodeAt(0) === 0xfeff ? normalizedInput.slice(1) : normalizedInput;
  if (!normalized) {
    return '';
  }

  if (!options?.parseMarkdown) {
    throw new Error('stripFencedCodeBlocks requires a parseMarkdown callback.');
  }

  const tree = options.parseMarkdown(normalized);
  const replacements: Array<{ start: number; end: number; value: string }> = [];

  visitTree(tree, 'code', (node: any) => {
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
      const parsed = parseHtmlPreviewMeta(extractRawFenceMeta(normalized, node), {
        parseMarkdown: options.parseMarkdown,
      });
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
