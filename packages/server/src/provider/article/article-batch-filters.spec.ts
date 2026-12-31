import { buildArticleWhere } from 'src/storage/structured-data.sql';
import { ArticleProvider } from './article.provider';

describe('Article query filters and batchUpdate', () => {
  it('builds SQL predicates for hidden, private, contentFormat, hasTop, and seriesId', () => {
    const res = buildArticleWhere({
      includeHidden: true,
      includeDelete: false,
      hidden: true,
      private: true,
      contentFormat: 'html',
      hasTop: true,
      seriesId: 7,
    });

    expect(res.whereSql).toContain('a.hidden = $1');
    expect(res.whereSql).toContain('a.private_flag = TRUE');
    expect(res.whereSql).toContain('a.content_format = $2');
    expect(res.whereSql).toContain('COALESCE(a.top_value, 0) > 0');
    expect(res.whereSql).toContain('vanblog_series_items si');
    expect(res.params).toEqual([true, 'html', 7]);

    const nonPrivate = buildArticleWhere({
      includeHidden: false,
      hidden: true,
      private: false,
      hasTop: false,
    });
    // Public queries ignore admin-only hidden filter and apply hasTop=false / private=false cleanly.
    expect(nonPrivate.whereSql).toContain('a.hidden = FALSE');
    expect(nonPrivate.whereSql).toContain('NOT (a.private_flag = TRUE');
    expect(nonPrivate.whereSql).toContain('COALESCE(a.top_value, 0) <= 0');
  });

  it('batch updates categories, tags modes, hidden/top, and validates private password rules', async () => {
    const articles = new Map<number, any>([
      [
        1,
        {
          id: 1,
          title: 'First',
          content: 'Body 1',
          category: 'Tech',
          categories: ['Tech'],
          tags: ['ts'],
          hidden: false,
          private: false,
          top: 0,
        },
      ],
      [
        2,
        {
          id: 2,
          title: 'Second',
          content: 'Body 2',
          category: 'SecretCat',
          categories: ['SecretCat'],
          tags: ['ops', 'legacy'],
          hidden: false,
          private: false,
          top: 0,
        },
      ],
    ]);

    const structuredDataService = {
      getArticleById: jest.fn(async (id: number) => articles.get(id) || null),
      upsertArticle: jest.fn(async (art: any) => {
        articles.set(art.id, { ...art });
      }),
      getCategoriesByNames: jest.fn(async (names: string[]) =>
        names.includes('SecretCat')
          ? [{ name: 'SecretCat', private: true, password: 'hashed-password' }]
          : [],
      ),
    };
    const metaProvider = {
      updateTotalWords: jest.fn(),
    };

    const provider = new ArticleProvider(
      metaProvider as any,
      {} as any,
      structuredDataService as any,
    );

    const res = await provider.batchUpdate({
      ids: [1, 2],
      tags: ['featured'],
      tagsMode: 'add',
      hidden: true,
      top: 5,
    });
    expect(res.updatedCount).toBe(2);
    expect(articles.get(1).tags).toEqual(['ts', 'featured']);
    expect(articles.get(1).hidden).toBe(true);
    expect(articles.get(1).top).toBe(5);

    // Setting private=true without a password fails for article 1 (public category), succeeds for article 2 (protected category).
    const privateRes = await provider.batchUpdate({
      ids: [1, 2],
      private: true,
    });
    expect(privateRes.updatedIds).toEqual([2]);
    expect(privateRes.failed).toEqual([
      {
        id: 1,
        message: 'Private articles require a password or a password-protected category',
      },
    ]);
    expect(articles.get(2).private).toBe(true);
    expect(articles.get(1).private).toBe(false);
  });
});
