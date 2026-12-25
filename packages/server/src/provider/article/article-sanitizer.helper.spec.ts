import { NotAcceptableException } from '@nestjs/common';
import type { Article } from 'src/scheme/article.schema';
import { HTML_ARTICLE_PREVIEW_TEXT } from 'src/types/content-format';
import {
  applyPublicPrivacyWithCategoryMap,
  collectArticleCategoryNames,
  formatArticleOptionResult,
  getArticleViewProjection,
  hasArticleCategory,
  hasSubstantiveRevisionChange,
  maskArticleContent,
  maskArticleSearchFields,
  matchesSanitizedSearch,
  normalizeArticleCategoryPayload,
  projectArticleForView,
  projectPublicWorkItem,
  sanitizePublicListContent,
  toArticleSearchResults,
  toPublicArticles,
  trimArticleList,
  ARTICLE_ADMIN_VIEW,
  ARTICLE_LIST_VIEW,
  ARTICLE_PUBLIC_VIEW,
} from './article-sanitizer.helper';

describe('article-sanitizer.helper', () => {
  it('returns the expected view projection for each article view', () => {
    expect(getArticleViewProjection('admin')).toBe(ARTICLE_ADMIN_VIEW);
    expect(getArticleViewProjection('list')).toBe(ARTICLE_LIST_VIEW);
    expect(getArticleViewProjection('public')).toBe(ARTICLE_PUBLIC_VIEW);
  });

  it('normalizes categories and rejects missing required categories', () => {
    expect(
      normalizeArticleCategoryPayload({ category: ' Tech ', categories: ['Tech', 'Ops', ''] }, true),
    ).toEqual({
      category: 'Tech',
      categories: ['Tech', 'Ops'],
    });
    expect(normalizeArticleCategoryPayload({ category: ' ', categories: [] }, false)).toEqual({});
    expect(() => normalizeArticleCategoryPayload({ categories: [] }, true)).toThrow(
      NotAcceptableException,
    );
    expect(hasArticleCategory({ categories: ['Alpha', 'Beta'] }, ' Beta ')).toBe(true);
    expect(hasArticleCategory({ categories: ['Alpha'] }, '')).toBe(false);
  });

  it('strips sensitive fields and metadata when projecting protected or non-discoverable articles', () => {
    const projectedList = projectArticleForView(
      {
        id: 1,
        title: 'Secret Post',
        content: 'confidential',
        password: 'hashed-password',
        coverImage: 'https://example.com/cover.png',
        summary: 'secret summary',
        categories: ['Members'],
      },
      'list',
    ) as Record<string, unknown>;
    expect(projectedList.content).toBeUndefined();
    expect(projectedList.password).toBeUndefined();
    expect(projectedList.private).toBe(true);
    expect(projectedList.coverImage).toBeNull();
    expect(projectedList.summary).toBeNull();
    expect(projectedList.publicDiscoverable).toBe(false);

    const projectedPublic = projectArticleForView(
      {
        id: 2,
        title: 'Public Post',
        content: 'hello',
        password: '',
        coverImage: 'javascript:alert(1)',
        summary: 'Safe summary',
        categories: ['Notes'],
      },
      'public',
    ) as Record<string, unknown>;
    expect(projectedPublic.password).toBeUndefined();
    expect(projectedPublic.content).toBe('hello');
    expect(projectedPublic.coverImage).toBeNull();
    expect(projectedPublic.summary).toBe('Safe summary');
    expect(projectedPublic.publicDiscoverable).toBe(true);
  });

  it('fails closed in applyPublicPrivacyWithCategoryMap when category privacy lookup fails', () => {
    const articles = [
      {
        id: 1,
        title: 'Categorized',
        content: 'should be hidden',
        coverImage: 'https://example.com/a.png',
        summary: 'visible?',
        categories: ['PrivateMaybe'],
      },
      {
        id: 2,
        title: 'Uncategorized',
        content: 'public text',
        summary: 'ok',
        categories: [],
      },
    ];
    expect(collectArticleCategoryNames(articles)).toEqual(['PrivateMaybe']);

    const failClosed = applyPublicPrivacyWithCategoryMap(articles, {
      ok: false,
      privateMap: new Map(),
    });
    expect(failClosed[0].private).toBe(true);
    expect(failClosed[0].content).toBeUndefined();
    expect(failClosed[0].publicDiscoverable).toBe(false);
    expect(failClosed[1].publicDiscoverable).toBe(true);

    const normal = applyPublicPrivacyWithCategoryMap(
      [{ ...articles[0], hidden: true }],
      { ok: true, privateMap: new Map([['PrivateMaybe', false]]) },
    );
    expect(normal[0].coverImage).toBeNull();
    expect(normal[0].summary).toBeNull();
    expect(normal[0].publicDiscoverable).toBe(false);
  });

  it('sanitizes and masks public list content and search fields', () => {
    const maskText = (text: string) => text.replace(/secret/gi, '[MASKED]');
    expect(sanitizePublicListContent({ private: true, content: 'secret' }, { preview: true })).toBeUndefined();
    expect(
      sanitizePublicListContent({ contentFormat: 'html', content: '<p>secret</p>' }, { preview: true }),
    ).toBe(HTML_ARTICLE_PREVIEW_TEXT);

    const sanitized = sanitizePublicListContent(
      { id: 3, updatedAt: '2026-01-01', content: 'Hello secret world' },
      { preview: false, maskText },
    );
    expect(sanitized).toContain('[MASKED]');
    expect(sanitized).not.toContain('secret');

    const maskedFields = maskArticleSearchFields(
      { id: 3, title: 'Secret title', content: 'secret body', tags: ['secret-tag'], category: 'secret-cat' },
      maskText,
    );
    expect(matchesSanitizedSearch(maskedFields, 'secret')).toBe(false);
    expect(matchesSanitizedSearch(maskedFields, '[masked]')).toBe(true);
    expect(maskArticleContent({ id: 3, content: 'secret' }, maskText)).toBe('[MASKED]');
  });

  it('detects substantive revision changes while ignoring tag ordering', () => {
    const base = {
      title: 'T',
      content: 'Body',
      contentFormat: 'markdown',
      category: 'A',
      categories: ['A'],
      tags: ['z', 'a'],
      pathname: 'post-1',
    };
    expect(hasSubstantiveRevisionChange(base, { ...base, tags: ['a', 'z'] })).toBe(false);
    expect(hasSubstantiveRevisionChange(base, { ...base, title: 'T2' })).toBe(true);
    expect(hasSubstantiveRevisionChange(base, { ...base, private: true })).toBe(true);
  });

  it('formats option query results with word counts, excludePrivate, and RSS opt-in', () => {
    const input = [
      { id: 1, title: 'Public', content: 'one two', categories: ['Tech'] },
      { id: 2, title: 'Private', content: 'secret words', private: true, categories: ['Ops'] },
    ];
    const counted = formatArticleOptionResult(
      input,
      2,
      { page: 1, pageSize: 10, regMatch: false, excludePrivate: true, withWordCount: true, toListView: true },
      true,
    );
    expect(counted.articles).toHaveLength(1);
    expect(counted.articles[0].content).toBeUndefined();
    expect(counted.totalWordCount).toBeGreaterThan(0);

    const rss = formatArticleOptionResult(
      [input[0]],
      1,
      { page: 1, pageSize: 10, regMatch: false },
      true,
      { allowFullPublicContent: true },
    );
    expect(rss.articles[0].content).toBe('one two');
  });

  it('projects works, public DTOs, search results, and trims excluded ids', () => {
    expect(
      projectPublicWorkItem({
        id: 10,
        title: 'Demo',
        pathname: ' demo-work ',
        coverImage: 'javascript:bad',
        summary: 'Short',
        categories: ['Showcase'],
        tags: ['ui', ''],
      }),
    ).toMatchObject({
      id: 10,
      pathname: 'demo-work',
      contentFormat: 'html',
      coverImage: null,
      summary: 'Short',
      category: 'Showcase',
      tags: ['ui'],
    });

    const hiddenArticle: Partial<Article> = {
      id: 1,
      title: 'Hidden',
      content: 'body',
      tags: [],
      category: 'A',
      hidden: true,
      coverImage: 'https://example.com/x.png',
      summary: 'secret',
    };
    const pub = toPublicArticles([hiddenArticle as Article]);
    expect(pub[0].coverImage).toBeNull();
    expect(pub[0].summary).toBeNull();

    const searchArticle: Partial<Article> = {
      id: 7,
      title: 'Hit',
      category: 'Cat',
      tags: ['t'],
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
    expect(toArticleSearchResults([searchArticle as Article])[0].categories).toEqual(['Cat']);
    expect(trimArticleList([{ id: 1 }, { id: 2 }, { id: 3 }], 2, 2)).toEqual([
      { id: 1 },
      { id: 3 },
    ]);
  });
});
