import { createHash } from 'node:crypto';
import { SearchChunkInput, SearchSnippetSegment, SearchSourceType, SearchVisibility } from 'src/types/search.dto';
import {
  parseHtmlPreviewFenceInfo,
  stripFencedBlocksWithMarkdownIt,
} from 'src/utils/htmlPreviewMarkdown';
import { extractSearchQueryTerms, tokenizeSearchText } from './search-tokenizer';

const DEFAULT_CHUNK_MAX_CHARS = 460;
const DEFAULT_CHUNK_MIN_CHARS = 180;
const DEFAULT_CHUNK_OVERLAP = 60;

/** Mirrors packages/website/components/Markdown/heading.tsx normalizeHeadingTitle. */
export function normalizeHeadingAnchor(title: string): string {
  return String(title || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanInlineMarkdownForSearch(text: string): string {
  return String(text || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/data:[a-z0-9+/.-]+;base64,[A-Za-z0-9+/=]+/gi, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1$2')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\([\\`*_~#\[\](){}!+\-.])/g, '$1');
}

function stripFrontmatterAndComments(markdown: string): string {
  let text = String(markdown || '').replace(/\r\n/g, '\n');
  if (/^---\s*\n/.test(text)) {
    const endMatch = text.match(/^---\s*\n[\s\S]*?\n---\s*(?:\n|$)/);
    if (endMatch) {
      text = text.slice(endMatch[0].length);
    }
  }
  return text.replace(/<!--[\s\S]*?-->/g, ' ');
}

interface FenceOpenInfo {
  markerChar: '`' | '~';
  markerLength: number;
  lang: string;
  meta: string;
}

function parseFenceOpen(trimmedLine: string): FenceOpenInfo | null {
  const match = trimmedLine.match(/^(`{3,}|~{3,})(.*)$/);
  if (!match) {
    return null;
  }
  const marker = match[1];
  const markerChar = marker[0] as '`' | '~';
  const rest = (match[2] || '').trim();
  if (markerChar === '`' && rest.includes('`')) {
    return null;
  }
  const spaceIdx = rest.search(/\s/);
  const lang = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
  const meta = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1).trim();
  return {
    markerChar,
    markerLength: marker.length,
    lang,
    meta,
  };
}

function isFenceClose(trimmedLine: string, markerChar: '`' | '~', markerLength: number): boolean {
  const match = trimmedLine.match(/^(`{3,}|~{3,})\s*$/);
  return Boolean(match && match[1][0] === markerChar && match[1].length >= markerLength);
}

function extractHtmlPreviewTitleForSearch(meta: string): string {
  const { title } = parseHtmlPreviewFenceInfo(`html-preview ${meta || ''}`);
  return cleanInlineMarkdownForSearch(title)
    .replace(/\s+/g, ' ')
    .trim();
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decodeCommonHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
      return NAMED_HTML_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      const codePoint = Number.parseInt(lower.slice(2), 16);
      if (
        Number.isInteger(codePoint) &&
        codePoint >= 0x20 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return String.fromCodePoint(codePoint);
      }
    } else if (lower.startsWith('#')) {
      const codePoint = Number.parseInt(lower.slice(1), 10);
      if (
        Number.isInteger(codePoint) &&
        codePoint >= 0x20 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return String.fromCodePoint(codePoint);
      }
    }
    return match;
  });
}

function isMarkdownTableSeparatorLine(trimmedLine: string): boolean {
  if (!trimmedLine.includes('|') || !trimmedLine.includes('-')) {
    return false;
  }
  const stripped = trimmedLine.replace(/^\||\|$/g, '');
  if (!stripped.trim()) {
    return false;
  }
  return stripped.split('|').every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function cleanSectionBody(lines: string[]): string {
  const cleanedLines: string[] = [];
  let activeFence: { markerChar: '`' | '~'; markerLength: number; skipBody: boolean } | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!activeFence) {
      const opened = parseFenceOpen(trimmed);
      if (opened) {
        const isHtmlPreview = opened.lang.toLowerCase() === 'html-preview';
        if (isHtmlPreview) {
          const previewTitle = extractHtmlPreviewTitleForSearch(opened.meta);
          if (previewTitle) {
            cleanedLines.push(previewTitle);
          }
        }
        activeFence = {
          markerChar: opened.markerChar,
          markerLength: opened.markerLength,
          skipBody: isHtmlPreview,
        };
        continue;
      }
    } else {
      if (isFenceClose(trimmed, activeFence.markerChar, activeFence.markerLength)) {
        activeFence = null;
        continue;
      }
      if (activeFence.skipBody) {
        continue;
      }
      const normalizedCode = trimmed
        .replace(/data:[a-z0-9+/.-]+;base64,[A-Za-z0-9+/=]+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (normalizedCode) {
        cleanedLines.push(normalizedCode);
      }
      continue;
    }

    const withoutPrefix = rawLine
      .replace(/^\s{0,3}>\s?/, '')
      .replace(/^\s{0,3}(?:[-*+]\s+|\d+\.\s+)/, '');

    if (isMarkdownTableSeparatorLine(withoutPrefix.trim())) {
      continue;
    }

    const cleaned = decodeCommonHtmlEntities(cleanInlineMarkdownForSearch(withoutPrefix))
      .replace(/(^|\s)#{1,6}\s+/g, '$1')
      .replace(/https?:\/\/[^\s)]+/g, (url) => {
        try {
          const parsed = new URL(url);
          return parsed.hostname;
        } catch {
          return ' ';
        }
      })
      .replace(/[ \t]+/g, ' ')
      .trim();

    if (cleaned) {
      cleanedLines.push(cleaned);
    }
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface MarkdownSection {
  heading: string | null;
  headingAnchor: string | null;
  body: string;
}

export function splitMarkdownSections(markdown: string): MarkdownSection[] {
  const source = stripFencedBlocksWithMarkdownIt(stripFrontmatterAndComments(markdown), {
    onlyHtmlPreview: true,
    keepPreviewTitle: true,
  });
  const lines = source.split('\n');
  const sections: MarkdownSection[] = [];

  let currentHeading: string | null = null;
  let currentAnchor: string | null = null;
  let buffer: string[] = [];
  let activeFence: { markerChar: '`' | '~'; markerLength: number } | null = null;

  const flush = () => {
    const body = cleanSectionBody(buffer);
    if (body || currentHeading) {
      sections.push({
        heading: currentHeading,
        headingAnchor: currentAnchor,
        body,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!activeFence) {
      const opened = parseFenceOpen(trimmed);
      if (opened) {
        activeFence = {
          markerChar: opened.markerChar,
          markerLength: opened.markerLength,
        };
        buffer.push(line);
        continue;
      }
    } else {
      if (isFenceClose(trimmed, activeFence.markerChar, activeFence.markerLength)) {
        activeFence = null;
      }
      buffer.push(line);
      continue;
    }

    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      flush();
      const headingText = normalizeHeadingAnchor(cleanInlineMarkdownForSearch(headingMatch[2]));
      currentHeading = headingText || null;
      currentAnchor = currentHeading;
      continue;
    }

    buffer.push(line);
  }

  flush();
  return sections;
}

function findSplitOffset(text: string, start: number, maxEnd: number): number {
  if (maxEnd >= text.length) {
    return text.length;
  }

  const minEnd = Math.min(maxEnd, start + DEFAULT_CHUNK_MIN_CHARS);
  const window = text.slice(start, maxEnd);

  const paragraphIdx = window.lastIndexOf('\n\n');
  if (paragraphIdx >= DEFAULT_CHUNK_MIN_CHARS) {
    return start + paragraphIdx;
  }

  const newlineIdx = window.lastIndexOf('\n');
  if (newlineIdx >= DEFAULT_CHUNK_MIN_CHARS) {
    return start + newlineIdx;
  }

  for (let i = window.length - 1; i >= minEnd - start; i--) {
    const ch = window[i];
    if (ch === '。' || ch === '！' || ch === '？' || ch === '.' || ch === '!' || ch === '?') {
      return start + i + 1;
    }
  }

  const spaceIdx = window.lastIndexOf(' ');
  if (spaceIdx >= DEFAULT_CHUNK_MIN_CHARS) {
    return start + spaceIdx;
  }

  return maxEnd;
}

export function splitSectionTextIntoChunks(
  body: string,
  maxChars = DEFAULT_CHUNK_MAX_CHARS,
  overlap = DEFAULT_CHUNK_OVERLAP,
): string[] {
  const normalized = String(body || '').trim();
  if (!normalized) {
    return [];
  }
  if (normalized.length <= maxChars) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    const maxEnd = Math.min(normalized.length, start + maxChars);
    const end = findSplitOffset(normalized, start, maxEnd);
    const piece = normalized.slice(start, end).trim();
    if (piece) {
      chunks.push(piece);
    }
    if (end >= normalized.length) {
      break;
    }
    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart;
  }

  return chunks;
}

/**
 * Extracts readable topic text from MindElixir JSON when present, falling back to Markdown/plain text.
 */
export function extractMindMapText(description: string, content: string): string {
  const parts: string[] = [];
  if (description?.trim()) {
    parts.push(description.trim());
  }
  const raw = String(content || '').trim();
  if (raw) {
    if (raw.startsWith('{') || raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        const topics: string[] = [];
        const walk = (node: any) => {
          if (!node || typeof node !== 'object') return;
          if (typeof node.topic === 'string' && node.topic.trim()) {
            topics.push(node.topic.trim());
          }
          if (Array.isArray(node.tags)) {
            for (const tag of node.tags) {
              if (typeof tag === 'string' && tag.trim()) topics.push(tag.trim());
            }
          }
          if (Array.isArray(node.children)) {
            for (const child of node.children) walk(child);
          }
          if (node.nodeData) {
            walk(node.nodeData);
          }
        };
        walk(parsed);
        if (topics.length) {
          parts.push(topics.join('\n'));
          return parts.join('\n\n');
        }
      } catch {
        // Fall through to raw text cleanup when JSON parsing fails.
      }
    }
    parts.push(raw);
  }
  return parts.join('\n\n');
}

export interface ChunkBuildSource {
  visibility: SearchVisibility;
  sourceType: SearchSourceType;
  sourceId: string;
  pathname?: string | null;
  title: string;
  category?: string | null;
  categories?: string[];
  tags?: string[];
  author?: string | null;
  content: string;
  createdAt?: Date | string | number;
  updatedAt?: Date | string | number;
}

function toSafeDate(value: unknown): Date {
  const parsed = value ? new Date(value as any) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

function computeChunkHash(parts: {
  title: string;
  heading: string | null;
  categories: string[];
  tags: string[];
  contentPlain: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify(parts))
    .digest('hex');
}

export function buildSearchChunksForSource(source: ChunkBuildSource): SearchChunkInput[] {
  const title = String(source.title || '').trim() || `${source.sourceType} ${source.sourceId}`;
  const categories = Array.from(
    new Set(
      [
        ...(Array.isArray(source.categories) ? source.categories : []),
        ...(source.category ? [source.category] : []),
      ]
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  );
  const category = String(source.category || categories[0] || '').trim() || null;
  const tags = Array.from(
    new Set((source.tags || []).map((item) => String(item || '').trim()).filter(Boolean)),
  );
  const author = String(source.author || '').trim() || null;
  const createdAt = toSafeDate(source.createdAt);
  const updatedAt = toSafeDate(source.updatedAt || source.createdAt);

  const tokenizedTitle = tokenizeSearchText(title);
  const tokenizedMeta = tokenizeSearchText([category || '', ...categories, ...tags, author || ''].join(' '));

  const sections = splitMarkdownSections(source.content || '');
  const rawChunks: Array<{
    heading: string | null;
    headingAnchor: string | null;
    contentPlain: string;
  }> = [];

  for (const section of sections) {
    const bodyPieces = splitSectionTextIntoChunks(section.body);
    if (bodyPieces.length === 0 && section.heading) {
      rawChunks.push({
        heading: section.heading,
        headingAnchor: section.headingAnchor,
        contentPlain: section.heading,
      });
      continue;
    }
    for (const piece of bodyPieces) {
      rawChunks.push({
        heading: section.heading,
        headingAnchor: section.headingAnchor,
        contentPlain: piece,
      });
    }
  }

  if (rawChunks.length === 0) {
    const fallbackText = cleanInlineMarkdownForSearch(
      [title, ...categories, ...tags].filter(Boolean).join(' '),
    ).trim();
    rawChunks.push({
      heading: null,
      headingAnchor: null,
      contentPlain: fallbackText || title,
    });
  }

  return rawChunks.map((chunk, chunkIndex) => {
    const tokenizedHeading = chunk.heading ? tokenizeSearchText(chunk.heading) : '';
    const tokenizedContent = tokenizeSearchText(chunk.contentPlain);
    return {
      visibility: source.visibility,
      sourceType: source.sourceType,
      sourceId: String(source.sourceId),
      chunkIndex,
      pathname: source.pathname ? String(source.pathname) : null,
      title,
      heading: chunk.heading,
      headingAnchor: chunk.headingAnchor,
      category,
      categories,
      tags,
      author,
      contentPlain: chunk.contentPlain,
      tokenizedTitle,
      tokenizedMeta,
      tokenizedHeading,
      tokenizedContent,
      contentHash: computeChunkHash({
        title,
        heading: chunk.heading,
        categories,
        tags,
        contentPlain: chunk.contentPlain,
      }),
      sourceCreatedAt: createdAt,
      sourceUpdatedAt: updatedAt,
    };
  });
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

function clampSliceBoundsForSurrogates(
  text: string,
  rawStart: number,
  rawEnd: number,
): { start: number; end: number } {
  let start = rawStart;
  let end = rawEnd;
  if (
    start > 0 &&
    start < text.length &&
    isLowSurrogate(text.charCodeAt(start)) &&
    isHighSurrogate(text.charCodeAt(start - 1))
  ) {
    start += 1;
  }
  if (
    end > start &&
    end < text.length &&
    isHighSurrogate(text.charCodeAt(end - 1)) &&
    isLowSurrogate(text.charCodeAt(end))
  ) {
    end -= 1;
  }
  if (
    end === start &&
    rawEnd > rawStart &&
    start + 1 < text.length &&
    isHighSurrogate(text.charCodeAt(start)) &&
    isLowSurrogate(text.charCodeAt(start + 1))
  ) {
    end = start + 2;
  }
  return { start, end: Math.max(start, end) };
}

export function buildChunkSnippet(
  contentPlain: string,
  rawQuery: string,
  maxLength = 160,
): { snippet: string; snippetSegments: SearchSnippetSegment[] } {
  const compact = String(contentPlain || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!compact) {
    return { snippet: '', snippetSegments: [] };
  }

  const trimmedQuery = String(rawQuery || '').trim();
  const terms = extractSearchQueryTerms(trimmedQuery, 8);
  const highlightCandidates = Array.from(
    new Set(
      [...(trimmedQuery.length >= 2 ? [trimmedQuery.toLowerCase()] : []), ...terms]
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ).sort((left, right) => right.length - left.length);

  const lowerCompact = compact.toLowerCase();
  // Candidates are sorted longest-first, so stop once shorter terms cannot beat the best length found.
  let matchIndex = -1;
  let matchedLength = -1;
  for (const term of highlightCandidates) {
    if (matchedLength !== -1 && term.length < matchedLength) {
      break;
    }
    const idx = lowerCompact.indexOf(term.toLowerCase());
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
      matchedLength = term.length;
    }
  }

  let rawStart = 0;
  let rawEnd = Math.min(compact.length, maxLength);
  if (compact.length > maxLength && matchIndex !== -1) {
    rawStart = Math.max(0, matchIndex - Math.floor(maxLength * 0.35));
    rawEnd = Math.min(compact.length, rawStart + maxLength);
    if (rawEnd - rawStart < maxLength && rawStart > 0) {
      rawStart = Math.max(0, rawEnd - maxLength);
    }
  }

  const { start, end } = clampSliceBoundsForSurrogates(compact, rawStart, rawEnd);
  let excerpt = compact.slice(start, end).trim();
  if (start > 0) {
    excerpt = `...${excerpt}`;
  }
  if (end < compact.length) {
    excerpt = `${excerpt}...`;
  }

  if (!highlightCandidates.length) {
    return {
      snippet: excerpt,
      snippetSegments: [{ text: excerpt, highlight: false }],
    };
  }

  const pattern = new RegExp(
    `(${highlightCandidates.map(escapeRegExpLiteral).join('|')})`,
    'gi',
  );
  const snippetSegments: SearchSnippetSegment[] = [];
  let cursor = 0;

  for (const match of excerpt.matchAll(pattern)) {
    const matchedText = match[0];
    const index = match.index ?? -1;
    if (!matchedText || index < cursor) {
      continue;
    }
    if (index > cursor) {
      snippetSegments.push({
        text: excerpt.slice(cursor, index),
        highlight: false,
      });
    }
    snippetSegments.push({
      text: matchedText,
      highlight: true,
    });
    cursor = index + matchedText.length;
  }

  if (cursor < excerpt.length) {
    snippetSegments.push({
      text: excerpt.slice(cursor),
      highlight: false,
    });
  }

  return {
    snippet: excerpt,
    snippetSegments: snippetSegments.length ? snippetSegments : [{ text: excerpt, highlight: false }],
  };
}
