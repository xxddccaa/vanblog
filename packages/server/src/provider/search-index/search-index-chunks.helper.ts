import { HTML_ARTICLE_PREVIEW_TEXT, normalizeContentFormat } from 'src/types/content-format';
import type { SearchSourceType, SearchVisibility } from 'src/types/search.dto';
import { buildArticlePreview } from 'src/utils/articlePreview';
import { stripFencedBlocksWithMarkdownIt } from 'src/utils/htmlPreviewMarkdown';
import type { PublicMasker } from 'src/utils/publicMask';
import { buildSearchChunksForSource, extractMindMapText } from './search-chunker';

export interface SearchIndexItem {
  id: number;
  pathname?: string;
  title: string;
  category: string;
  categories?: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  preview: string;
  searchText: string;
}

export interface UnifiedSearchResult {
  type: SearchSourceType;
  id: number | string;
  pathname?: string;
  title: string;
  preview: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export type MaskCachedFn = (masker: PublicMasker, key: string, text: string) => string;
export type ToPublicArticlePathFn = (
  article: Record<string, unknown>,
  masker: PublicMasker,
) => string | undefined;

type SourceRecord = Record<string, unknown>;

const toIsoTimestamp = (value: unknown, fallback?: unknown): string =>
  new Date((value ?? fallback) as string | number | Date).toISOString();

const toStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => String(item ?? '')) : [];

export function getSearchArticleCategories(article: unknown): string[] {
  const record = (article && typeof article === 'object' ? article : {}) as SourceRecord;
  const source =
    Array.isArray(record.categories) && record.categories.length
      ? record.categories
      : record.category
        ? [record.category]
        : [];
  return Array.from(new Set(source.map((item) => String(item || '').trim()).filter(Boolean)));
}

export function isArticlePubliclyIndexable(
  article: unknown,
  privateCategorySet: ReadonlySet<string>,
): boolean {
  if (!article || typeof article !== 'object') {
    return false;
  }
  const record = article as SourceRecord;
  const hasPassword = Boolean(String(record.password || '').trim() || Boolean(record.hasPassword));
  if (record.deleted || record.hidden || record.private || hasPassword) {
    return false;
  }
  const categories = getSearchArticleCategories(record);
  return !categories.some((name) => privateCategorySet.has(name));
}

export function buildMomentTitle(content: string, id: number | string): string {
  const plain = buildArticlePreview(content || '', 48)
    .replace(/\s+/g, ' ')
    .trim();
  return plain || `Moment ${id}`;
}

export function buildMaskedPublicArticleChunks(
  article: unknown,
  masker: PublicMasker,
  maskCachedFn?: MaskCachedFn,
  toPublicArticlePathFn?: ToPublicArticlePathFn,
) {
  const record = (article && typeof article === 'object' ? article : {}) as SourceRecord;
  const maskText = (value: unknown) =>
    masker.active ? masker.mask(String(value ?? '')) : String(value ?? '');
  const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
  const rawContent = String(record.content || '');
  const sanitizedMarkdown = isHtml
    ? ''
    : stripFencedBlocksWithMarkdownIt(rawContent, {
        onlyHtmlPreview: true,
        keepPreviewTitle: true,
      });
  const cacheKey = `article:${String(record.id ?? '')}:${String(record.updatedAt || record.createdAt || '')}:search-sanitized`;
  const maskedContent = isHtml
    ? ''
    : masker.active && maskCachedFn
      ? maskCachedFn(masker, cacheKey, sanitizedMarkdown)
      : maskText(sanitizedMarkdown);
  const categories = getSearchArticleCategories(record).map((item) => maskText(item));
  const category = record.category ? maskText(record.category) : categories[0] || null;
  const tags = Array.isArray(record.tags)
    ? record.tags.map((item) => maskText(item)).filter(Boolean)
    : [];
  const rawPathname = record.pathname ? String(record.pathname) : undefined;
  const pathname =
    rawPathname && !masker.hasHit(rawPathname)
      ? toPublicArticlePathFn
        ? toPublicArticlePathFn(record, masker)
        : rawPathname
      : undefined;

  return buildSearchChunksForSource({
    visibility: 'public',
    sourceType: 'article',
    sourceId: String(record.id ?? ''),
    pathname,
    title: maskText(record.title || ''),
    category,
    categories,
    tags,
    author: record.author ? maskText(record.author) : null,
    content: isHtml ? '' : maskedContent,
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildAdminArticleChunks(article: unknown) {
  const record = (article && typeof article === 'object' ? article : {}) as SourceRecord;
  const categories = getSearchArticleCategories(record);
  const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
  return buildSearchChunksForSource({
    visibility: 'admin',
    sourceType: 'article',
    sourceId: String(record.id ?? ''),
    pathname: record.pathname ? String(record.pathname) : undefined,
    title: String(record.title || ''),
    category: (record.category as string | undefined) || categories[0] || null,
    categories,
    tags: Array.isArray(record.tags) ? toStringArray(record.tags) : [],
    author: (record.author as string | undefined) || null,
    content: isHtml ? '' : String(record.content || ''),
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildMomentChunks(
  visibility: SearchVisibility,
  moment: unknown,
  masker: PublicMasker,
  maskCachedFn?: MaskCachedFn,
) {
  const record = (moment && typeof moment === 'object' ? moment : {}) as SourceRecord;
  const rawContent = String(record.content || '');
  const content =
    visibility === 'public' && masker.active
      ? maskCachedFn
        ? maskCachedFn(
            masker,
            `moment:${String(record.id ?? '')}:${String(record.updatedAt || record.createdAt || '')}`,
            rawContent,
          )
        : masker.mask(rawContent)
      : rawContent;

  return buildSearchChunksForSource({
    visibility,
    sourceType: 'moment',
    sourceId: String(record.id ?? ''),
    pathname: null,
    title: buildMomentTitle(content, String(record.id ?? '')),
    category: null,
    categories: [],
    tags: [],
    author: null,
    content,
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildDraftChunks(draft: unknown) {
  const record = (draft && typeof draft === 'object' ? draft : {}) as SourceRecord;
  const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
  return buildSearchChunksForSource({
    visibility: 'admin',
    sourceType: 'draft',
    sourceId: String(record.id ?? ''),
    pathname: null,
    title: String(record.title || ''),
    category: (record.category as string | undefined) || null,
    categories: record.category ? [String(record.category)] : [],
    tags: Array.isArray(record.tags) ? toStringArray(record.tags) : [],
    author: (record.author as string | undefined) || null,
    content: isHtml ? '' : String(record.content || ''),
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildDocumentChunks(document: unknown) {
  const record = (document && typeof document === 'object' ? document : {}) as SourceRecord;
  const docType = typeof record.type === 'string' && record.type ? record.type : 'document';
  return buildSearchChunksForSource({
    visibility: 'admin',
    sourceType: 'document',
    sourceId: String(record.id ?? ''),
    pathname: null,
    title: String(record.title || ''),
    category: docType,
    categories: record.type ? [String(record.type)] : [],
    tags: [],
    author: (record.author as string | undefined) || null,
    content: String(record.content || ''),
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildMindMapChunks(mindMap: unknown) {
  const record = (mindMap && typeof mindMap === 'object' ? mindMap : {}) as SourceRecord;
  const id = String(record._id || record.id || '');
  const extracted = extractMindMapText(
    String(record.description || ''),
    String(record.content || ''),
  );
  return buildSearchChunksForSource({
    visibility: 'admin',
    sourceType: 'mindmap',
    sourceId: id,
    pathname: null,
    title: String(record.title || ''),
    category: null,
    categories: [],
    tags: [],
    author: (record.author as string | undefined) || null,
    content: extracted,
    createdAt: record.createdAt as Date | string,
    updatedAt: (record.updatedAt || record.createdAt) as Date | string,
  });
}

export function buildStaticSearchIndexItems(
  articles: ReadonlyArray<unknown>,
  masker: PublicMasker,
  maskCachedFn?: MaskCachedFn,
): SearchIndexItem[] {
  const mask = (value: unknown) => masker.mask(String(value ?? ''));
  return articles.map((article) => {
    const record = (article && typeof article === 'object' ? article : {}) as SourceRecord;
    // Mask before building previews or lower-casing so partial masked tokens cannot survive truncation.
    const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
    const sanitizedMarkdown = isHtml
      ? ''
      : stripFencedBlocksWithMarkdownIt(String(record.content || ''), {
          onlyHtmlPreview: true,
          keepPreviewTitle: true,
        });
    const content = isHtml
      ? ''
      : masker.active
        ? maskCachedFn
          ? maskCachedFn(
              masker,
              `article:${String(record.id ?? '')}:${String(record.updatedAt || record.createdAt || '')}:search-sanitized`,
              sanitizedMarkdown,
            )
          : mask(sanitizedMarkdown)
        : sanitizedMarkdown;
    const preview = isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(content, 280);
    const title = masker.active ? mask(record.title) : (record.title as string);
    const category =
      masker.active && record.category ? mask(record.category) : (record.category as string);
    const tags = (Array.isArray(record.tags) ? record.tags : []).map((tag) =>
      masker.active ? mask(tag) : String(tag ?? ''),
    );
    const categories = getSearchArticleCategories(record).map((item) =>
      masker.active ? mask(item) : item,
    );
    const rawPathname = record.pathname ? String(record.pathname) : undefined;
    const pathname = rawPathname && !masker.hasHit(rawPathname) ? rawPathname : undefined;

    return {
      id: Number(record.id),
      pathname,
      title,
      category,
      categories,
      tags,
      createdAt: toIsoTimestamp(record.createdAt),
      updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
      preview,
      searchText: Array.from(
        new Set([title, ...categories, category, ...tags, preview].filter(Boolean)),
      )
        .join(' ')
        .toLowerCase(),
    };
  });
}

export function normalizeArticleSearchResult(article: unknown): UnifiedSearchResult {
  const record = (article && typeof article === 'object' ? article : {}) as SourceRecord;
  const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
  return {
    type: 'article',
    id: record.id as number | string,
    pathname: record.pathname as string | undefined,
    title: String(record.title ?? ''),
    preview: isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(String(record.content || ''), 280),
    category: record.category as string | undefined,
    categories: getSearchArticleCategories(record),
    tags: Array.isArray(record.tags) ? toStringArray(record.tags) : [],
    createdAt: toIsoTimestamp(record.createdAt),
    updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
  };
}

export function normalizeMomentSearchResult(moment: unknown): UnifiedSearchResult {
  const record = (moment && typeof moment === 'object' ? moment : {}) as SourceRecord;
  const preview = buildArticlePreview(String(record.content || ''), 200);
  return {
    type: 'moment',
    id: record.id as number | string,
    title: preview.slice(0, 48) || `Moment ${String(record.id ?? '')}`,
    preview,
    createdAt: toIsoTimestamp(record.createdAt),
    updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
  };
}

export function normalizeDraftSearchResult(draft: unknown): UnifiedSearchResult {
  const record = (draft && typeof draft === 'object' ? draft : {}) as SourceRecord;
  const isHtml = normalizeContentFormat(record.contentFormat) === 'html';
  return {
    type: 'draft',
    id: record.id as number | string,
    title: String(record.title ?? ''),
    preview: isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(String(record.content || ''), 240),
    category: record.category as string | undefined,
    tags: Array.isArray(record.tags) ? toStringArray(record.tags) : [],
    createdAt: toIsoTimestamp(record.createdAt),
    updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
  };
}

export function normalizeDocumentSearchResult(document: unknown): UnifiedSearchResult {
  const record = (document && typeof document === 'object' ? document : {}) as SourceRecord;
  return {
    type: 'document',
    id: record.id as number | string,
    title: String(record.title ?? ''),
    preview: buildArticlePreview(String(record.content || ''), 240),
    category: (record.type as string | undefined) || 'document',
    createdAt: toIsoTimestamp(record.createdAt),
    updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
  };
}

export function normalizeMindMapSearchResult(mindMap: unknown): UnifiedSearchResult {
  const record = (mindMap && typeof mindMap === 'object' ? mindMap : {}) as SourceRecord;
  return {
    type: 'mindmap',
    id: (record._id || record.id) as number | string,
    title: String(record.title ?? ''),
    preview: buildArticlePreview(String(record.description || record.content || ''), 220),
    createdAt: toIsoTimestamp(record.createdAt),
    updatedAt: toIsoTimestamp(record.updatedAt, record.createdAt),
  };
}

export function filterActiveSearchSources<
  TArticle extends { id?: number | string; deleted?: boolean },
  TMoment extends { id?: number | string; deleted?: boolean },
  TDraft extends { id?: number | string; deleted?: boolean },
  TDocument extends { id?: number | string; deleted?: boolean; isSearchResult?: boolean; type?: string },
  TMindMap extends { _id?: unknown; id?: number | string; deleted?: boolean },
>(sources: {
  articles?: ReadonlyArray<TArticle>;
  moments?: ReadonlyArray<TMoment>;
  drafts?: ReadonlyArray<TDraft>;
  documents?: ReadonlyArray<TDocument>;
  mindMaps?: ReadonlyArray<TMindMap>;
}) {
  const activeArticles = (sources.articles || []).filter((item) => item && !item.deleted);
  const activeMoments = (sources.moments || []).filter((item) => item && !item.deleted);
  const activeDrafts = (sources.drafts || []).filter((item) => item && !item.deleted);
  const activeDocuments = (sources.documents || []).filter(
    (item) => item && !item.deleted && item.isSearchResult !== false && item.type !== 'library',
  );
  const activeMindMaps = (sources.mindMaps || []).filter((item) => item && !item.deleted);

  return {
    activeArticles,
    activeMoments,
    activeDrafts,
    activeDocuments,
    activeMindMaps,
    totalSources:
      activeArticles.length +
      activeMoments.length +
      activeDrafts.length +
      activeDocuments.length +
      activeMindMaps.length,
  };
}

export function mergeLegacySearchResults(
  groups: {
    articles: ReadonlyArray<unknown>;
    moments: ReadonlyArray<unknown>;
    drafts: ReadonlyArray<unknown>;
    documents: ReadonlyArray<unknown>;
    mindMaps: ReadonlyArray<unknown>;
  },
  limit: number,
): UnifiedSearchResult[] {
  return [
    ...groups.articles.slice(0, limit).map((article) => normalizeArticleSearchResult(article)),
    ...groups.moments.slice(0, limit).map((moment) => normalizeMomentSearchResult(moment)),
    ...groups.drafts.slice(0, limit).map((draft) => normalizeDraftSearchResult(draft)),
    ...groups.documents
      .filter((document) => (document as { isSearchResult?: boolean } | null)?.isSearchResult !== false)
      .slice(0, limit)
      .map((document) => normalizeDocumentSearchResult(document)),
    ...groups.mindMaps.slice(0, limit).map((mindMap) => normalizeMindMapSearchResult(mindMap)),
  ]
    .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime())
    .slice(0, limit);
}
