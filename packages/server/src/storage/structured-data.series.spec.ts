import { ConflictException } from '@nestjs/common';
import {
  ensureStructuredDataForeignKeys,
  ensureStructuredDataSchema,
  NUMERIC_ID_SEQUENCES,
} from './structured-data.schema';
import { StructuredDataService } from './structured-data.service';

describe('StructuredDataService series schema, locking, visibility CTE, and backup mapping', () => {
  it('registers vanblog_series_id_seq and idempotently enforces vanblog_series_items article_id FK with orphan cleanup', async () => {
    expect(NUMERIC_ID_SEQUENCES.some((seq) => seq.name === 'vanblog_series_id_seq')).toBe(true);

    const executedSql: string[] = [];
    const store = {
      query: jest.fn(async (sql: string) => {
        executedSql.push(sql);
        if (sql.includes('DELETE FROM vanblog_series_items')) {
          return { rows: [], rowCount: 2 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };

    await ensureStructuredDataSchema(store as any);
    await ensureStructuredDataSchema(store as any);
    const schemaOnlyJoined = executedSql.join('\n');
    expect(schemaOnlyJoined).not.toContain('ADD CONSTRAINT vanblog_series_items_article_id_fkey');

    const logs: string[] = [];
    await ensureStructuredDataForeignKeys(store as any, (msg) => logs.push(msg));

    const seriesTableSql = executedSql.find((sql) =>
      sql.includes('CREATE TABLE IF NOT EXISTS vanblog_series ('),
    );
    const seriesItemsTableSql = executedSql.find((sql) =>
      sql.includes('CREATE TABLE IF NOT EXISTS vanblog_series_items ('),
    );
    const seriesDeleteSql = executedSql.find((sql) =>
      sql.includes('DELETE FROM vanblog_series_items si'),
    );
    const seriesFkMigrationSql = executedSql.find(
      (sql) =>
        sql.includes('vanblog_series_items_article_id_fkey') &&
        sql.includes('ADD CONSTRAINT vanblog_series_items_article_id_fkey'),
    );

    expect(seriesTableSql).toBeDefined();
    expect(seriesTableSql).toContain("status TEXT NOT NULL DEFAULT 'draft'");
    expect(seriesItemsTableSql).toBeDefined();
    expect(seriesItemsTableSql).toContain(
      'series_id BIGINT NOT NULL REFERENCES vanblog_series(id) ON DELETE CASCADE',
    );
    expect(seriesItemsTableSql).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(seriesDeleteSql).toBeDefined();
    expect(seriesFkMigrationSql).toBeDefined();
    expect(seriesFkMigrationSql).toContain('REFERENCES vanblog_articles(id)');
    expect(seriesFkMigrationSql).toContain('ON DELETE CASCADE');
    expect(seriesFkMigrationSql).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(logs).toContain(
      'Deleted 2 orphan row(s) from vanblog_series_items before adding vanblog_series_items_article_id_fkey',
    );
  });

  it('truncates vanblog_series_items and vanblog_series on full backup restore cleanup', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.clearStructuredDataForRestore([0]);

    const queries = store.query.mock.calls.map(([sql]) => String(sql));
    expect(queries).toContain('TRUNCATE TABLE vanblog_series_items, vanblog_series CASCADE');
  });

  it('rejects concurrent replaceSeriesItems edits with ConflictException when expectedVersion mismatches', async () => {
    const txQuery = jest.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return { rows: [{ id: '5', slug: 'k8s-notes', version: '3' }] };
      }
      return { rows: [] };
    });
    const store = {
      query: jest.fn(),
      withTransaction: jest.fn(async (cb: any) => await cb(txQuery)),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.replaceSeriesItems(5, 2, [10, 11])).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(txQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM vanblog_series_items'),
      expect.anything(),
    );
  });

  it('filters hidden/private chapters before window functions in getPublicArticleSeriesNav', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({
        rows: [
          {
            series_id: '7',
            series_slug: 'system-design',
            series_title: 'System Design',
            chapter_num: 1,
            total_chapters: 2,
            prev_id: null,
            prev_title: null,
            prev_pathname: null,
            next_id: '20',
            next_title: 'Chapter Two',
            next_pathname: 'chapter-two',
          },
        ],
      }),
    };
    const service = new StructuredDataService(store as any);

    const nav = await service.getPublicArticleSeriesNav(10);

    const sql = String(store.query.mock.calls[0][0]);
    const visibleIdx = sql.indexOf('visible_chapters AS (');
    const windowedIdx = sql.indexOf('windowed AS (');
    const hiddenIdx = sql.indexOf('a.hidden = FALSE');
    expect(visibleIdx).toBeGreaterThan(-1);
    expect(hiddenIdx).toBeGreaterThan(visibleIdx);
    expect(hiddenIdx).toBeLessThan(windowedIdx);
    expect(sql).toContain('FROM vanblog_series_items si0');
    expect(sql).toContain('si0.series_id = s.id');
    expect(sql).toContain('si0.article_id = $1');
    expect(nav).toEqual([
      {
        id: 7,
        slug: 'system-design',
        title: 'System Design',
        chapter: 1,
        total: 2,
        previous: null,
        next: { id: 20, title: 'Chapter Two', pathname: 'chapter-two' },
      },
    ]);
  });

  it('swaps mapped article IDs and removes deleted IDs atomically in remapSeriesArticleIds', async () => {
    const txQueries: Array<{ sql: string; params: any[] }> = [];
    const txQuery = jest.fn(async (sql: string, params: any[] = []) => {
      txQueries.push({ sql, params });
      if (sql.includes('DELETE FROM vanblog_series_items WHERE article_id')) {
        return { rows: [{ series_id: '4' }] };
      }
      if (sql.includes('FROM vanblog_series') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: '4' }] };
      }
      if (sql.includes('SELECT DISTINCT ON (series_id, article_id)')) {
        return {
          rows: [
            { series_id: '4', article_id: '1', position: 1, created_at: '2026-01-01T00:00:00Z' },
            { series_id: '4', article_id: '2', position: 2, created_at: '2026-01-02T00:00:00Z' },
          ],
        };
      }
      return { rows: [] };
    });
    const store = {
      query: jest.fn(),
      withTransaction: jest.fn(async (cb: any) => await cb(txQuery)),
    };
    const service = new StructuredDataService(store as any);

    await service.remapSeriesArticleIds(
      new Map([
        [1, 2],
        [2, 1],
      ]),
      [99],
    );

    const lockIdx = txQueries.findIndex(
      (q) => q.sql.includes('FROM vanblog_series') && q.sql.includes('FOR UPDATE'),
    );
    const snapshotIdx = txQueries.findIndex((q) =>
      q.sql.includes('SELECT DISTINCT ON (series_id, article_id)'),
    );
    expect(lockIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeLessThan(snapshotIdx);
    const insertCall = txQueries.find(
      (q) =>
        q.sql.includes('INSERT INTO vanblog_series_items') && q.sql.includes('unnest('),
    );
    expect(insertCall).toBeDefined();
    expect(insertCall!.params[0]).toEqual([4, 4]);
    expect(insertCall!.params[1]).toEqual([2, 1]);
    expect(insertCall!.params[2]).toEqual([1, 2]);
  });

  it('remaps valid article IDs, clears items for empty restored series, and honors replaceAll', async () => {
    const txQueries: Array<{ sql: string; params: any[] }> = [];
    const txQuery = jest.fn(async (sql: string, params: any[] = []) => {
      txQueries.push({ sql, params });
      if (sql.includes('SELECT id::text AS id, slug FROM vanblog_series')) {
        return { rows: [] };
      }
      if (sql.includes('SELECT id::text AS id FROM vanblog_articles')) {
        return { rows: [{ id: '101' }, { id: '102' }] };
      }
      return { rows: [] };
    });
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      withTransaction: jest.fn(async (cb: any) => await cb(txQuery)),
    };
    const service = new StructuredDataService(store as any);

    const res = await service.restoreSeriesForBackup(
      [
        { id: 3, slug: 'restored-series', title: 'Restored', status: 'published', sortOrder: 1 },
        { id: 4, slug: 'cleared-series', title: 'Cleared', status: 'draft', sortOrder: 2 },
      ],
      [
        { seriesId: 3, articleId: 1, position: 1 },
        { seriesId: 3, articleId: 9, position: 2 },
        { seriesId: 3, articleId: 2, position: 3 },
        { seriesId: 4, articleId: 9, position: 1 },
      ],
      {
        articleIdMap: new Map([
          [1, 101],
          [2, 102],
        ]),
        ambiguousOldIds: new Set([9]),
        replaceAll: true,
      },
    );

    expect(res).toEqual({ seriesCount: 2, itemCount: 2, skippedItems: 2 });
    const lockAllIdx = txQueries.findIndex(
      (q) => q.sql === 'SELECT id FROM vanblog_series ORDER BY id ASC FOR UPDATE',
    );
    const deleteAllSeriesIdx = txQueries.findIndex((q) => q.sql === 'DELETE FROM vanblog_series');
    expect(lockAllIdx).toBeGreaterThan(-1);
    expect(lockAllIdx).toBeLessThan(deleteAllSeriesIdx);
    expect(txQueries.some((q) => q.sql === 'DELETE FROM vanblog_series_items')).toBe(false);
    const clearedItemsCall = txQueries.find((q) =>
      q.sql.includes('DELETE FROM vanblog_series_items WHERE series_id = ANY($1::bigint[])'),
    );
    expect(clearedItemsCall?.params[0]).toEqual([3, 4]);
    const insertItems = txQueries.find((q) =>
      q.sql.includes('INSERT INTO vanblog_series_items'),
    );
    expect(insertItems).toBeDefined();
    expect(insertItems!.params[1]).toEqual([101, 102]);
    expect(insertItems!.params[2]).toEqual([1, 2]);

    txQueries.length = 0;
    const emptyRes = await service.restoreSeriesForBackup([], [], { replaceAll: true });
    expect(emptyRes).toEqual({ seriesCount: 0, itemCount: 0, skippedItems: 0 });
    expect(txQueries.some((q) => q.sql.includes('DELETE FROM vanblog_series'))).toBe(true);
  });

  it('paginates series items before aggregating tags in listPublicSeriesItems', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '25' }] })
        .mockResolvedValueOnce({
          rows: [
            {
              id: '10',
              title: 'Part 1',
              pathname: 'part-1',
              content_format: 'markdown',
              tags: ['go'],
              position: 1,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            },
          ],
        }),
    };
    const service = new StructuredDataService(store as any);

    const res = await service.listPublicSeriesItems(3, { page: 2, pageSize: 5 });

    const dataSql = String(store.query.mock.calls[1][0]);
    const pagedCteIdx = dataSql.indexOf('WITH paged_items AS (');
    const limitIdx = dataSql.indexOf('LIMIT $2 OFFSET $3');
    const tagsAggIdx = dataSql.indexOf('array_agg(t.tag_name');
    expect(pagedCteIdx).toBeGreaterThan(-1);
    expect(limitIdx).toBeGreaterThan(pagedCteIdx);
    expect(tagsAggIdx).toBeGreaterThan(limitIdx);
    expect(store.query.mock.calls[1][1]).toEqual([3, 5, 5]);
    expect(res.total).toBe(25);
    expect(res.items[0]).toMatchObject({ id: 10, tags: ['go'], position: 1 });
  });
});
