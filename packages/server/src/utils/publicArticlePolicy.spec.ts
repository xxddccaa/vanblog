import {
  buildPublicDiscoverableArticleSql,
  extractArticleCategoryNames,
  isArticlePublicDiscoverable,
  sanitizePublicImageUrl,
} from './publicArticlePolicy';

describe('publicArticlePolicy', () => {
  it('builds SQL enforcing non-deleted, non-hidden, non-private, passwordless, and non-private-category articles', () => {
    const sql = buildPublicDiscoverableArticleSql('art');
    expect(sql).toContain('art.deleted = FALSE');
    expect(sql).toContain('art.hidden = FALSE');
    expect(sql).toContain('art.private_flag = FALSE');
    expect(sql).toContain("NULLIF(BTRIM(COALESCE(art.password, '')), '') IS NULL");
    expect(sql).toContain('FROM vanblog_categories c');
    expect(sql).toContain('c.private_flag = TRUE');
    expect(sql).toContain('c.name = art.category');
    expect(sql).toContain('c.name = ANY(COALESCE(art.categories');
  });

  it('fails closed when category privacy set is missing or article belongs to any restricted state', () => {
    const emptyPrivateCats = new Set<string>();
    const withSecretCat = new Set<string>(['SecretNotes']);

    expect(
      isArticlePublicDiscoverable({ id: 1, category: 'Tech', categories: ['Tech'] }, null),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable({ id: 1, deleted: true, category: 'Tech' }, emptyPrivateCats),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable({ id: 1, hidden: true, category: 'Tech' }, emptyPrivateCats),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable({ id: 1, private: true, category: 'Tech' }, emptyPrivateCats),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable({ id: 1, password: ' secret ', category: 'Tech' }, emptyPrivateCats),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable(
        { id: 1, category: 'Tech', categories: ['Tech', 'SecretNotes'] },
        withSecretCat,
      ),
    ).toBe(false);
    expect(
      isArticlePublicDiscoverable(
        { id: 1, category: 'SecretNotes', categories: ['Tech'] },
        withSecretCat,
      ),
    ).toBe(false);

    expect(
      isArticlePublicDiscoverable(
        { id: 1, hidden: false, private: false, deleted: false, password: '   ', categories: ['Tech'] },
        withSecretCat,
      ),
    ).toBe(true);
    expect(extractArticleCategoryNames({ category: 'Legacy', categories: [] })).toEqual(['Legacy']);
    expect(extractArticleCategoryNames({ category: 'Legacy', categories: ['Public'] })).toEqual([
      'Public',
      'Legacy',
    ]);
  });

  it('allows only safe static or http(s) URLs in sanitizePublicImageUrl', () => {
    expect(sanitizePublicImageUrl('/static/img/cover.webp')).toBe('/static/img/cover.webp');
    expect(sanitizePublicImageUrl('https://cdn.example.com/cover.png')).toBe(
      'https://cdn.example.com/cover.png',
    );
    expect(sanitizePublicImageUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePublicImageUrl('data:image/svg+xml,<svg/>')).toBeNull();
    expect(sanitizePublicImageUrl('//evil.example.com/x.png')).toBeNull();
    expect(sanitizePublicImageUrl('   ')).toBeNull();
  });
});
