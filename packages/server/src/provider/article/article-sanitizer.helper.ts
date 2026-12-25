import { NotAcceptableException } from '@nestjs/common';
import type { Article } from 'src/scheme/article.schema';
import type { SearchArticleOption } from 'src/types/article.dto';
import { HTML_ARTICLE_PREVIEW_TEXT, normalizeContentFormat } from 'src/types/content-format';
import { buildArticleMarkdownPreview } from 'src/utils/articlePreview';
import {
  extractSearchableMarkdownContent,
  stripFencedBlocksWithMarkdownIt,
} from 'src/utils/htmlPreviewMarkdown';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import type { PublicTextMasker } from 'src/utils/publicMask/types';
import { wordCount } from 'src/utils/wordCount';

export type ArticleView = 'admin' | 'public' | 'list';

export interface PublicArticleOutputOptions {
  /** When set, previews, word counts, and search matching use masked text. */
  maskText?: PublicTextMasker;
  /** Internal opt-in for RSS feeds that render full Markdown bodies without truncation. */
  allowFullPublicContent?: boolean;
}

export interface CategoryPrivacyMapResult {
  ok: boolean;
  privateMap: Map<string, boolean>;
}

type CategoryBearing = { category?: string; categories?: string[] };
type ArticleRecord = Record<string, unknown>;

const unwrapDocument = (article: unknown): ArticleRecord => {
  if (!article || typeof article !== 'object') {
    return {};
  }
  const candidate = article as { _doc?: unknown };
  const source =
    candidate._doc && typeof candidate._doc === 'object' ? candidate._doc : article;
  return { ...(source as ArticleRecord) };
};

export const ARTICLE_PUBLIC_VIEW = {
  title: 1,
  content: 1,
  contentFormat: 1,
  tags: 1,
  category: 1,
  categories: 1,
  updatedAt: 1,
  createdAt: 1,
  lastVisitedTime: 1,
  id: 1,
  top: 1,
  _id: 0,
  viewer: 1,
  visited: 1,
  private: 1,
  hidden: 1,
  author: 1,
  copyright: 1,
  pathname: 1,
  coverImage: 1,
  summary: 1,
};

export const ARTICLE_ADMIN_VIEW = {
  title: 1,
  content: 1,
  contentFormat: 1,
  tags: 1,
  category: 1,
  categories: 1,
  lastVisitedTime: 1,
  updatedAt: 1,
  createdAt: 1,
  id: 1,
  top: 1,
  hidden: 1,
  password: 1,
  private: 1,
  _id: 0,
  viewer: 1,
  visited: 1,
  author: 1,
  copyright: 1,
  pathname: 1,
  coverImage: 1,
  summary: 1,
};

export const ARTICLE_LIST_VIEW = {
  title: 1,
  contentFormat: 1,
  tags: 1,
  category: 1,
  categories: 1,
  updatedAt: 1,
  lastVisitedTime: 1,
  createdAt: 1,
  id: 1,
  top: 1,
  hidden: 1,
  private: 1,
  _id: 0,
  viewer: 1,
  visited: 1,
  author: 1,
  copyright: 1,
  pathname: 1,
  coverImage: 1,
  summary: 1,
};

export const ARTICLE_OVERVIEW_VIEW = {
  ...ARTICLE_LIST_VIEW,
  content: 1,
};

export function getArticleViewProjection(view: ArticleView) {
  switch (view) {
    case 'list':
      return ARTICLE_LIST_VIEW;
    case 'public':
      return ARTICLE_PUBLIC_VIEW;
    case 'admin':
    default:
      return ARTICLE_ADMIN_VIEW;
  }
}

export function normalizeCategoryList(article: CategoryBearing = {}): string[] {
  const rawCategories = Array.isArray(article.categories) ? article.categories : [];
  const source = rawCategories.length ? rawCategories : article.category ? [article.category] : [];
  return [...new Set(source.map((item) => String(item || '').trim()).filter(Boolean))];
}

export function hasArticleCategory(article: CategoryBearing, category: string): boolean {
  const normalizedCategory = String(category || '').trim();
  if (!normalizedCategory) {
    return false;
  }
  return normalizeCategoryList(article).includes(normalizedCategory);
}

export function normalizeArticleCategoryPayload<T extends CategoryBearing>(
  payload: T,
  requireCategory: boolean,
): T & { category?: string; categories?: string[] } {
  const categories = normalizeCategoryList(payload);
  if (requireCategory && categories.length === 0) {
    throw new NotAcceptableException('至少需要选择一个分类 / 专栏！');
  }
  if (categories.length === 0) {
    const { categories: _categories, category: _category, ...rest } = payload;
    return rest as T & { category?: string; categories?: string[] };
  }
  return {
    ...payload,
    category: categories[0],
    categories,
  };
}

export function withNormalizedCategoryFields<T extends CategoryBearing>(article: T): T {
  if (!article) {
    return article;
  }
  const categories = normalizeCategoryList(article);
  const contentFormat = normalizeContentFormat(
    (article as { contentFormat?: unknown }).contentFormat,
  );
  return {
    ...article,
    category: article.category || categories[0],
    categories,
    contentFormat,
  };
}

export function trimArticleList<T extends { id: number }>(
  articles: T[],
  limit: number,
  excludeId?: number,
): T[] {
  return articles.filter((article) => article.id !== excludeId).slice(0, limit);
}

export function toPublicArticles(oldArticles: Article[]) {
  return oldArticles.map((item) => {
    const record = item as unknown as ArticleRecord;
    const hasPassword = Boolean(
      String(record.password || '').trim() || Boolean(record.hasPassword),
    );
    const isNonDiscoverable = Boolean(
      record.private || record.privateCategory || record.hidden || record.deleted || hasPassword,
    );
    return {
      title: item.title,
      content: item.content,
      contentFormat: normalizeContentFormat(record.contentFormat),
      tags: item.tags,
      category: item.category,
      categories: normalizeCategoryList(item),
      coverImage: isNonDiscoverable ? null : sanitizePublicImageUrl(record.coverImage),
      summary: isNonDiscoverable ? null : sanitizeArticleSummary(record.summary),
      updatedAt: item.updatedAt,
      createdAt: item.createdAt,
      id: item.id,
      top: item.top,
    };
  });
}

export function projectArticleForView(article: unknown, view: ArticleView): ArticleRecord | unknown {
  if (!article) {
    return article;
  }
  const payload = withNormalizedCategoryFields(unwrapDocument(article) as CategoryBearing) as ArticleRecord;
  const hasPassword = Boolean(String(payload.password || '').trim() || Boolean(payload.hasPassword));
  const isPrivateCategory = Boolean(payload.privateCategory);
  const isProtected = Boolean(payload.private || isPrivateCategory || hasPassword);
  const isNonDiscoverable = Boolean(payload.deleted || payload.hidden || isProtected);
  delete payload.hasPassword;
  delete payload.privateCategory;

  if (view === 'list') {
    delete payload.content;
    delete payload.password;
  }
  if (view === 'public') {
    delete payload.password;
  }
  if (view === 'public' || view === 'list') {
    if (isProtected) {
      payload.private = true;
      payload.content = undefined;
    }
    if (isNonDiscoverable) {
      payload.coverImage = null;
      payload.summary = null;
      payload.publicDiscoverable = false;
    } else {
      payload.coverImage = sanitizePublicImageUrl(payload.coverImage);
      payload.summary = sanitizeArticleSummary(payload.summary);
      payload.publicDiscoverable =
        payload.publicDiscoverable === undefined ? true : Boolean(payload.publicDiscoverable);
    }
  }
  return payload;
}

export function collectArticleCategoryNames(articles: unknown[]): string[] {
  if (!Array.isArray(articles) || articles.length === 0) {
    return [];
  }
  return [
    ...new Set(
      articles
        .flatMap((article) => normalizeCategoryList(unwrapDocument(article) as CategoryBearing))
        .filter(Boolean),
    ),
  ];
}

export function applyPublicPrivacyWithCategoryMap(
  articles: unknown[],
  categoryPrivacy: CategoryPrivacyMapResult,
): ArticleRecord[] {
  if (!Array.isArray(articles) || articles.length === 0) {
    return [];
  }

  return articles.map((article) => {
    const payload = unwrapDocument(article);
    const articleCategories = normalizeCategoryList(payload as CategoryBearing);
    const isPrivateInArticle = Boolean(payload.private);
    // Fail closed when category privacy lookup failed so protected posts never leak metadata.
    const isPrivateInCategory =
      Boolean(payload.privateCategory) ||
      (!categoryPrivacy.ok && articleCategories.length > 0) ||
      articleCategories.some((category) => Boolean(categoryPrivacy.privateMap.get(category)));
    const hasPassword = Boolean(String(payload.password || '').trim() || Boolean(payload.hasPassword));
    const isHiddenOrDeleted = Boolean(payload.hidden || payload.deleted);
    delete payload.password;
    delete payload.hasPassword;
    delete payload.privateCategory;

    if (isPrivateInArticle || isPrivateInCategory || hasPassword) {
      return {
        ...payload,
        content: undefined,
        coverImage: null,
        summary: null,
        private: true,
        publicDiscoverable: false,
      };
    }

    if (isHiddenOrDeleted) {
      return {
        ...payload,
        coverImage: null,
        summary: null,
        publicDiscoverable: false,
      };
    }

    return {
      ...payload,
      coverImage: sanitizePublicImageUrl(payload.coverImage),
      summary: sanitizeArticleSummary(payload.summary),
      publicDiscoverable: true,
    };
  });
}

export function matchesSanitizedSearch(article: unknown, search: string): boolean {
  if (!search) {
    return true;
  }
  const record = (article && typeof article === 'object' ? article : {}) as ArticleRecord;
  const searchableContent = extractSearchableMarkdownContent(
    typeof record.content === 'string' ? record.content : '',
    typeof record.contentFormat === 'string' ? record.contentFormat : undefined,
  );
  const haystacks = [
    record.title,
    searchableContent || undefined,
    record.category,
    ...normalizeCategoryList(record as CategoryBearing),
    ...(Array.isArray(record.tags) ? record.tags : []),
  ]
    .filter(Boolean)
    .map((item) => String(item).toLocaleLowerCase());

  return haystacks.some((item) => item.includes(search));
}

export function maskArticleContent(article: unknown, maskText?: PublicTextMasker): string {
  const record = (article && typeof article === 'object' ? article : {}) as ArticleRecord;
  const content = typeof record.content === 'string' ? record.content : '';
  if (!maskText || !content) {
    return content;
  }
  return maskText(
    content,
    `article:${String(record.id ?? '')}:${String(record.updatedAt || record.createdAt || '')}`,
  );
}

export function maskSanitizedArticleContent(
  article: unknown,
  content: string,
  maskText?: PublicTextMasker,
): string {
  if (!maskText || !content) {
    return content;
  }
  const record = (article && typeof article === 'object' ? article : {}) as ArticleRecord;
  return maskText(
    content,
    `article:${String(record.id ?? '')}:${String(record.updatedAt || record.createdAt || '')}:sanitized`,
  );
}

export function sanitizePublicListContent(
  article: unknown,
  options: { preview: boolean; maskText?: PublicTextMasker },
): string | undefined {
  const record = (article && typeof article === 'object' ? article : {}) as ArticleRecord;
  if (record.private) {
    return undefined;
  }
  if (normalizeContentFormat(record.contentFormat) === 'html') {
    return HTML_ARTICLE_PREVIEW_TEXT;
  }
  const stripped = stripFencedBlocksWithMarkdownIt(String(record.content || ''), {
    onlyHtmlPreview: true,
    keepPreviewTitle: true,
  });
  const masked = maskSanitizedArticleContent(record, stripped, options.maskText);
  return options.preview ? buildArticleMarkdownPreview(masked) : masked;
}

/** Copies the fields public search matches against, masked. */
export function maskArticleSearchFields(article: unknown, maskText: PublicTextMasker) {
  const record = (article && typeof article === 'object' ? article : {}) as ArticleRecord;
  const contentFormat = normalizeContentFormat(record.contentFormat);
  return {
    title: maskText(String(record.title || '')),
    contentFormat,
    content: contentFormat === 'html' ? '' : maskArticleContent(record, maskText),
    category: maskText(String(record.category || '')),
    categories: normalizeCategoryList(record as CategoryBearing).map((item) => maskText(item)),
    tags: (Array.isArray(record.tags) ? record.tags : []).map((item) =>
      maskText(String(item)),
    ),
  };
}

export function projectPublicWorkItem(item: unknown) {
  const record = (item && typeof item === 'object' ? item : {}) as ArticleRecord;
  const categories = normalizeCategoryList(record as CategoryBearing);
  const pathname = record.pathname ? String(record.pathname).trim() : undefined;
  return {
    id: Number(record.id),
    title: String(record.title || ''),
    ...(pathname ? { pathname } : {}),
    contentFormat: 'html' as const,
    coverImage: sanitizePublicImageUrl(record.coverImage),
    summary: sanitizeArticleSummary(record.summary),
    category: (record.category as string | undefined) || categories[0],
    categories,
    tags: Array.isArray(record.tags) ? record.tags.filter(Boolean) : [],
    top: Number(record.top || 0),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function toArticleSearchResults(articles: Article[]) {
  return articles.map((each) => ({
    title: each.title,
    id: each.id,
    category: each.category,
    categories: normalizeCategoryList(each),
    tags: each.tags,
    updatedAt: each.updatedAt,
    createdAt: each.createdAt,
  }));
}

export function normalizeRevisionStringList(values?: unknown): string[] {
  return Array.isArray(values)
    ? values.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
}

export function hasSubstantiveRevisionChange(before: unknown, after: unknown): boolean {
  const beforeRecord = (before && typeof before === 'object' ? before : {}) as ArticleRecord;
  const afterRecord = (after && typeof after === 'object' ? after : {}) as ArticleRecord;
  const beforeCategories = normalizeCategoryList(beforeRecord as CategoryBearing);
  const afterCategories = normalizeCategoryList(afterRecord as CategoryBearing);
  const beforeTags = normalizeRevisionStringList(beforeRecord.tags);
  const afterTags = normalizeRevisionStringList(afterRecord.tags);

  return (
    String(beforeRecord.title || '') !== String(afterRecord.title || '') ||
    String(beforeRecord.content || '') !== String(afterRecord.content || '') ||
    normalizeContentFormat(beforeRecord.contentFormat) !==
      normalizeContentFormat(afterRecord.contentFormat) ||
    String(beforeRecord.category || beforeCategories[0] || '') !==
      String(afterRecord.category || afterCategories[0] || '') ||
    JSON.stringify(beforeCategories) !== JSON.stringify(afterCategories) ||
    JSON.stringify([...beforeTags].sort()) !== JSON.stringify([...afterTags].sort()) ||
    String(beforeRecord.pathname || '') !== String(afterRecord.pathname || '') ||
    String(beforeRecord.copyright || '') !== String(afterRecord.copyright || '') ||
    String(beforeRecord.coverImage || '') !== String(afterRecord.coverImage || '') ||
    String(beforeRecord.summary || '') !== String(afterRecord.summary || '') ||
    Number(beforeRecord.top || 0) !== Number(afterRecord.top || 0) ||
    Boolean(beforeRecord.hidden) !== Boolean(afterRecord.hidden) ||
    Boolean(beforeRecord.private) !== Boolean(afterRecord.private)
  );
}

export function formatArticleOptionResult(
  initialArticles: unknown[],
  total: number,
  option: SearchArticleOption,
  isPublic: boolean,
  outputOptions: PublicArticleOutputOptions = {},
): { articles: Article[]; total: number; totalWordCount?: number } {
  const { maskText } = outputOptions;
  let articles = initialArticles as ArticleRecord[];

  if (isPublic && option.excludePrivate) {
    articles = articles.filter((article) => !article?.private);
  }

  const resData: { articles: Article[]; total: number; totalWordCount?: number } = {
    articles: [],
    total,
  };

  if (option.withWordCount) {
    let totalWordCount = 0;
    articles.forEach((article) => {
      if (!article?.private && normalizeContentFormat(article?.contentFormat) !== 'html') {
        const cleanBody = isPublic
          ? stripFencedBlocksWithMarkdownIt(String(article?.content || ''), {
              onlyHtmlPreview: true,
              keepPreviewTitle: true,
            })
          : String(article?.content || '');
        const maskedBody = isPublic
          ? maskSanitizedArticleContent(article, cleanBody, maskText)
          : maskArticleContent({ ...article, content: cleanBody }, maskText);
        totalWordCount += wordCount(maskedBody);
      }
    });
    resData.totalWordCount = totalWordCount;
  }

  if (isPublic && !(option.withWordCount && option.toListView)) {
    if (option.withPreviewContent) {
      articles = articles.map((article) => ({
        ...article,
        content: sanitizePublicListContent(article, { preview: true, maskText }),
      }));
    } else if (!option.toListView && !outputOptions?.allowFullPublicContent) {
      articles = articles.map((article) => ({
        ...article,
        content: sanitizePublicListContent(article, { preview: false, maskText }),
      }));
    }
  }

  if (option.withWordCount && option.toListView) {
    resData.articles = articles.map((article) => ({
      ...unwrapDocument(article),
      content: undefined,
      password: undefined,
    })) as unknown as Article[];
  } else if (option.toListView && !option.withPreviewContent) {
    resData.articles = articles.map((article) =>
      projectArticleForView(article, 'list'),
    ) as unknown as Article[];
  } else if (isPublic) {
    resData.articles = articles.map((article) =>
      projectArticleForView(article, 'public'),
    ) as unknown as Article[];
  } else {
    resData.articles = articles as unknown as Article[];
  }

  return resData;
}
