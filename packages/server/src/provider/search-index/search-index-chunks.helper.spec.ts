import { HTML_ARTICLE_PREVIEW_TEXT } from 'src/types/content-format';
import { INACTIVE_PUBLIC_MASKER, type PublicMasker } from 'src/utils/publicMask';
import {
  buildAdminArticleChunks,
  buildDocumentChunks,
  buildDraftChunks,
  buildMaskedPublicArticleChunks,
  buildMindMapChunks,
  buildMomentChunks,
  buildMomentTitle,
  buildStaticSearchIndexItems,
  filterActiveSearchSources,
  getSearchArticleCategories,
  isArticlePubliclyIndexable,
  mergeLegacySearchResults,
} from './search-index-chunks.helper';

const makeActiveMasker = (): PublicMasker => ({
  active: true,
  version: 'v-test',
  mask: (text: string) => text.replace(/secret/gi, '[REDACTED]'),
  hasHit: (text: string) => /secret/i.test(text),
  findHits: () => [],
});

describe('search-index-chunks.helper', () => {
  it('checks public indexability and extracts deduplicated categories', () => {
    expect(getSearchArticleCategories({ categories: [' A ', 'B', 'A'] })).toEqual(['A', 'B']);
    const priv = new Set(['Vault']);
    expect(isArticlePubliclyIndexable({ id: 1, categories: ['Public'] }, priv)).toBe(true);
    expect(isArticlePubliclyIndexable({ id: 2, categories: ['Vault'] }, priv)).toBe(false);
    expect(isArticlePubliclyIndexable({ id: 3, hidden: true }, priv)).toBe(false);
    expect(isArticlePubliclyIndexable({ id: 4, private: true }, priv)).toBe(false);
    expect(isArticlePubliclyIndexable({ id: 5, password: 'secret-password' }, priv)).toBe(false);
    expect(isArticlePubliclyIndexable({ id: 6, password: '   ' }, priv)).toBe(true);
    expect(isArticlePubliclyIndexable({ id: 7, hasPassword: true }, priv)).toBe(false);
    expect(isArticlePubliclyIndexable({ id: 8, password: null, hasPassword: false }, priv)).toBe(true);
    expect(buildMomentTitle('  hello   world  ', 9)).toBe('hello world');
    expect(buildMomentTitle('', 9)).toBe('Moment 9');
  });

  it('masks public article chunks and omits masked pathnames', () => {
    const masker = makeActiveMasker();
    const maskCached = jest.fn((_m, _key, text) => masker.mask(text));
    const chunks = buildMaskedPublicArticleChunks(
      {
        id: 1,
        pathname: 'secret-slug',
        title: 'Secret Note',
        category: 'SecretCat',
        tags: ['secret-tag'],
        author: 'secret-author',
        content: 'Body contains secret token',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
      masker,
      maskCached,
    );
    expect(maskCached).toHaveBeenCalledTimes(1);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].pathname).toBeNull();
    expect(chunks[0].title).toBe('[REDACTED] Note');
    expect(chunks[0].contentPlain).not.toContain('secret');

    const htmlChunks = buildMaskedPublicArticleChunks(
      {
        id: 2,
        contentFormat: 'html',
        title: 'Work',
        content: '<div>secret</div>',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      masker,
    );
    expect(htmlChunks[0].contentPlain).not.toContain('secret');
  });

  it('builds admin/moment/draft/document/mindmap chunks and static search index items', () => {
    const now = '2026-01-01T00:00:00.000Z';
    expect(buildAdminArticleChunks({ id: 1, title: 'T', content: 'C', createdAt: now }).length).toBeGreaterThan(0);
    expect(buildMomentChunks('public', { id: 2, content: 'secret', createdAt: now }, makeActiveMasker())[0].contentPlain).not.toContain('secret');
    expect(buildDraftChunks({ id: 3, title: 'D', content: 'X', createdAt: now }).length).toBeGreaterThan(0);
    expect(buildDocumentChunks({ id: 4, title: 'Doc', content: 'Body', createdAt: now })[0].category).toBe('document');
    expect(buildMindMapChunks({ _id: 'mm-1', title: 'Map', description: 'Root', createdAt: now })[0].sourceId).toBe('mm-1');

    const unmaskedItems = buildStaticSearchIndexItems(
      [{ id: 1, title: 'Plain', content: 'Hello', tags: [], createdAt: now, updatedAt: now }],
      INACTIVE_PUBLIC_MASKER,
    );
    expect(unmaskedItems[0].category).toBeUndefined();

    const maskedItems = buildStaticSearchIndexItems(
      [
        {
          id: 2,
          pathname: 'secret-path',
          title: 'Secret HTML',
          contentFormat: 'html',
          content: '<p>secret</p>',
          category: 'Secret',
          tags: ['secret'],
          createdAt: now,
          updatedAt: now,
        },
      ],
      makeActiveMasker(),
    );
    expect(maskedItems[0].pathname).toBeUndefined();
    expect(maskedItems[0].preview).toBe(HTML_ARTICLE_PREVIEW_TEXT);
    expect(maskedItems[0].searchText).not.toContain('secret');
  });

  it('filters active sources and merges legacy search results sorted by updatedAt desc', () => {
    const filtered = filterActiveSearchSources({
      articles: [{ id: 1 }, { id: 2, deleted: true }],
      moments: [{ id: 3 }],
      drafts: [],
      documents: [
        { id: 4 },
        { id: 5, isSearchResult: false },
        { id: 6, type: 'library' },
      ],
      mindMaps: [{ id: 7 }],
    });
    expect(filtered.activeDocuments).toEqual([{ id: 4 }]);
    expect(filtered.totalSources).toBe(4);

    const merged = mergeLegacySearchResults(
      {
        articles: [{ id: 1, title: 'A', content: 'x', createdAt: '2026-01-01', updatedAt: '2026-01-02' }],
        moments: [{ id: 2, content: 'M', createdAt: '2026-01-01', updatedAt: '2026-01-04' }],
        drafts: [],
        documents: [{ id: 3, title: 'Skip', isSearchResult: false, createdAt: '2026-01-01', updatedAt: '2026-01-05' }],
        mindMaps: [{ _id: 'mm', title: 'Map', description: 'd', createdAt: '2026-01-01', updatedAt: '2026-01-03' }],
      },
      2,
    );
    expect(merged.map((item) => item.type)).toEqual(['moment', 'mindmap']);
  });
});
