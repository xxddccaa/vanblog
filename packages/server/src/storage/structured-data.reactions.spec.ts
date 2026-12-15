import { ensureStructuredDataSchema } from './structured-data.schema';
import { StructuredDataService } from './structured-data.service';

describe('StructuredDataService reactions schema, idempotency, remapping, backup, and insights', () => {
  it('creates vanblog_article_reactions without FK to vanblog_articles and truncates it on restore cleanup', async () => {
    const executedSql: string[] = [];
    const store = {
      query: jest.fn(async (sql: string) => {
        executedSql.push(sql);
        return { rows: [], rowCount: 0 };
      }),
    };

    await ensureStructuredDataSchema(store as any);

    const reactionsTableSql = executedSql.find((sql) =>
      sql.includes('CREATE TABLE IF NOT EXISTS vanblog_article_reactions ('),
    );
    expect(reactionsTableSql).toBeDefined();
    expect(reactionsTableSql).toContain('article_id BIGINT NOT NULL');
    expect(reactionsTableSql).toContain(
      "CHECK (reaction IN ('like', 'fire', 'idea', 'celebrate'))",
    );
    expect(reactionsTableSql).toContain('CHECK (octet_length(voter_hash) = 32)');
    expect(reactionsTableSql).not.toMatch(/REFERENCES\s+vanblog_articles/i);
    expect(executedSql).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_article_reactions_created_article ON vanblog_article_reactions (created_at DESC, article_id)',
    );

    const service = new StructuredDataService(store as any);
    await service.clearStructuredDataForRestore([0]);
    const truncateCalls = store.query.mock.calls.map(([sql]) => String(sql));
    expect(truncateCalls).toContain('TRUNCATE TABLE vanblog_article_reactions');
  });

  it('executes idempotent active=true/false writes under transaction advisory lock and returns summary', async () => {
    const txCalls: Array<{ sql: string; params: any[] }> = [];
    const storeMap = new Set<string>();
    const voterA = Buffer.alloc(32, 0x11);

    const txQuery = jest.fn(async (sql: string, params: any[] = []) => {
      txCalls.push({ sql, params });
      if (sql.includes('INSERT INTO vanblog_article_reactions')) {
        storeMap.add(`${params[0]}:${params[1]}:${Buffer.from(params[2]).toString('hex')}`);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM vanblog_article_reactions')) {
        storeMap.delete(`${params[0]}:${params[1]}:${Buffer.from(params[2]).toString('hex')}`);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('GROUP BY reaction')) {
        const prefix = `${params[0]}:`;
        const hex = Buffer.from(params[1]).toString('hex');
        const byReaction = new Map<string, { total: number; mine: boolean }>();
        for (const entry of storeMap.values()) {
          if (!entry.startsWith(prefix)) continue;
          const [, reaction, entryHex] = entry.split(':');
          const cur = byReaction.get(reaction) || { total: 0, mine: false };
          cur.total += 1;
          if (entryHex === hex) cur.mine = true;
          byReaction.set(reaction, cur);
        }
        return {
          rows: Array.from(byReaction.entries()).map(([reaction, info]) => ({
            reaction,
            total: info.total,
            mine: info.mine,
          })),
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const service = new StructuredDataService({
      query: jest.fn(),
      withTransaction: jest.fn(async (cb: any) => await cb(txQuery)),
    } as any);

    const first = await service.setArticleReaction(42, 'like', voterA, true);
    const repeated = await service.setArticleReaction(42, 'like', voterA, true);
    expect(first).toEqual({
      counts: { like: 1, fire: 0, idea: 0, celebrate: 0 },
      mine: ['like'],
    });
    expect(repeated).toEqual(first);
    expect(
      txCalls.some((c) => c.sql.includes('pg_advisory_xact_lock(hashtext($1), hashtext($2))')),
    ).toBe(true);
    expect(
      txCalls.some((c) =>
        c.sql.includes('ON CONFLICT (article_id, reaction, voter_hash) DO NOTHING'),
      ),
    ).toBe(true);

    const removed = await service.setArticleReaction(42, 'like', voterA, false);
    const removedAgain = await service.setArticleReaction(42, 'like', voterA, false);
    expect(removed).toEqual({
      counts: { like: 0, fire: 0, idea: 0, celebrate: 0 },
      mine: [],
    });
    expect(removedAgain).toEqual(removed);
  });

  it('remaps article IDs with deduplication and deletes removed article reactions cleanly', async () => {
    const hash = Buffer.alloc(32, 0xab);
    const txQueries: Array<{ sql: string; params: any[] }> = [];
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
      withTransaction: jest.fn(async (cb: any) =>
        cb(async (sql: string, params: any[] = []) => {
          txQueries.push({ sql, params });
          if (sql.includes('SELECT article_id::text AS article_id')) {
            return {
              rows: [
                {
                  article_id: '10',
                  reaction: 'like',
                  voter_hash: hash,
                  created_at: new Date('2026-01-01T00:00:00Z'),
                },
                {
                  article_id: '20',
                  reaction: 'like',
                  voter_hash: hash,
                  created_at: new Date('2026-01-02T00:00:00Z'),
                },
              ],
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      ),
    };
    const service = new StructuredDataService(store as any);

    await service.remapReactionArticleIds(
      new Map([
        [10, 1],
        [20, 1],
      ]),
      [99],
    );

    expect(store.query).toHaveBeenCalledWith(
      'DELETE FROM vanblog_article_reactions WHERE article_id = ANY($1::bigint[])',
      [[99]],
    );
    const insertCall = txQueries.find((q) =>
      q.sql.includes('INSERT INTO vanblog_article_reactions'),
    );
    expect(insertCall).toBeDefined();
    expect(insertCall!.params[0]).toEqual([1]);
    expect(insertCall!.params[1]).toEqual(['like']);
  });

  it('restores backup reactions via articleIdMap while skipping ambiguous or missing articles', async () => {
    const txQueries: Array<{ sql: string; params: any[] }> = [];
    const store = {
      query: jest.fn(),
      withTransaction: jest.fn(async (cb: any) =>
        cb(async (sql: string, params: any[] = []) => {
          txQueries.push({ sql, params });
          if (sql.includes('SELECT id::text AS id FROM vanblog_articles')) {
            return { rows: [{ id: '100' }] };
          }
          return { rows: [], rowCount: 1 };
        }),
      ),
    };
    const service = new StructuredDataService(store as any);
    const hashHex = '0f'.repeat(32);

    const res = await service.restoreReactionsForBackup(
      [
        {
          articleId: 10,
          reaction: 'fire',
          voterHashHex: hashHex,
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          articleId: 20,
          reaction: 'like',
          voterHashHex: hashHex,
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          articleId: 10,
          reaction: 'invalid',
          voterHashHex: hashHex,
        },
      ],
      {
        articleIdMap: new Map([[10, 100]]),
        ambiguousOldIds: new Set([20]),
        replaceAll: true,
      },
    );

    expect(res).toEqual({ restoredCount: 1, skippedCount: 2 });
    const insertCall = txQueries.find((q) =>
      q.sql.includes('INSERT INTO vanblog_article_reactions'),
    );
    expect(insertCall!.params[0]).toEqual([100]);
    expect(insertCall!.params[1]).toEqual(['fire']);
  });

  it('aggregates welcome insights using public discoverability rules and non-deleted filters', async () => {
    const store = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('total_published_series')) {
          return {
            rows: [
              {
                total_published_series: 3,
                published_series: 2,
                published_works: 4,
                active_reactions: 18,
                period_reactions: 7,
              },
            ],
          };
        }
        if (sql.includes('period_reaction_count')) {
          return {
            rows: [
              {
                id: '42',
                title: 'HTML Visualizer',
                pathname: 'html-viz',
                content_format: 'html',
                viewer: 200,
                reaction_count: 11,
                period_reaction_count: 4,
                like_count: 5,
                fire_count: 3,
                idea_count: 2,
                celebrate_count: 1,
              },
            ],
          };
        }
        return {
          rows: [
            {
              id: '42',
              title: 'HTML Visualizer',
              pathname: 'html-viz',
              content_format: 'html',
              viewer: 200,
              visited: 95,
            },
          ],
        };
      }),
    };
    const service = new StructuredDataService(store as any);

    const insights = await service.getWelcomeInsights({ days: 7, limit: 5 });

    const summarySql = String(store.query.mock.calls[0][0]);
    expect(summarySql).toContain("a.content_format = 'html'");
    expect(summarySql).toContain('vanblog_categories c');
    expect(insights.publishedSeries).toBe(2);
    expect(insights.totalPublishedSeries).toBe(3);
    expect(insights.publishedWorks).toBe(4);
    expect(insights.activeReactions).toBe(18);
    expect(insights.periodReactions).toBe(7);
    expect(insights.topReactedArticles[0]).toEqual({
      id: 42,
      title: 'HTML Visualizer',
      pathname: 'html-viz',
      contentFormat: 'html',
      reactionCount: 11,
      periodReactionCount: 4,
      breakdown: { like: 5, fire: 3, idea: 2, celebrate: 1 },
      viewer: 200,
    });
    expect(insights.topViewedArticles[0].visited).toBe(95);
  });
});
