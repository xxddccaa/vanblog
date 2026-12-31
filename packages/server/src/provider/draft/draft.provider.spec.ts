import { BadRequestException, ConflictException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PostgresStoreService } from 'src/storage/postgres-store.service';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { DraftProvider } from './draft.provider';

describe('DraftProvider', () => {
  it('imports drafts incrementally without rebuilding the structured draft table', async () => {
    const provider = new DraftProvider({} as any, {} as any);
    provider.findOneByTitle = jest
      .fn()
      .mockResolvedValueOnce({ id: 10, title: 'Existing draft' })
      .mockResolvedValueOnce(null);
    provider.updateById = jest.fn().mockResolvedValue({ acknowledged: true } as any);
    provider.create = jest.fn().mockResolvedValue({ id: 11 } as any);

    await provider.importDrafts([
      { id: 1, title: 'Existing draft', content: 'updated' } as any,
      { id: 2, title: 'New draft', content: 'created' } as any,
    ]);

    expect(provider.updateById).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ title: 'Existing draft', deleted: false }),
    );
    expect(provider.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'New draft', content: 'created' }),
    );
  });

  it('returns no drafts for blank searches without querying storage', async () => {
    const searchDrafts = jest.fn().mockResolvedValue([]);
    const provider = new DraftProvider({} as any, { searchDrafts } as any);

    const result = await provider.searchByString('   ');

    expect(result).toEqual([]);
    expect(searchDrafts).not.toHaveBeenCalled();
  });

  it('publishes drafts even when the content does not include a more marker', async () => {
    const articleProvider = {
      create: jest.fn().mockResolvedValue({ id: 22, title: 'Published draft' }),
    };
    const provider = new DraftProvider(articleProvider as any, {} as any);

    provider.getById = jest.fn().mockResolvedValue({
      id: 21,
      title: 'Draft without more',
      content: 'plain content without marker',
      tags: ['draft'],
      category: '默认分类',
      author: 'tester',
    } as any);
    provider.deleteById = jest.fn().mockResolvedValue({ acknowledged: true } as any);

    const result = await provider.publish(21, {
      hidden: true,
      pathname: 'draft-without-more',
    } as any);

    expect(articleProvider.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Draft without more',
        content: 'plain content without marker',
        hidden: true,
        pathname: 'draft-without-more',
      }),
    );
    expect(provider.deleteById).toHaveBeenCalledWith(21);
    expect(result).toEqual({ id: 22, title: 'Published draft' });
  });

  it('schedules a draft publish with hashed password, validates pathname/date, and cancels cleanly', async () => {
    const articleProvider = {
      getByPathName: jest.fn().mockResolvedValue(null),
    };
    const structuredDataService = {
      getDraftById: jest.fn().mockResolvedValue({
        id: 35,
        title: 'Draft To Schedule',
        category: 'Engineering',
      }),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new DraftProvider(articleProvider as any, structuredDataService as any);

    await expect(
      provider.schedulePublish(35, { scheduledAt: 'not-a-date' } as any),
    ).rejects.toThrow(BadRequestException);

    await provider.schedulePublish(35, {
      scheduledAt: '2026-12-20T08:00:00.000Z',
      pathname: 'future-post',
      private: true,
      password: 'plain-secret-password',
      hidden: false,
      top: 5,
    });

    const updateArgs = structuredDataService.upsertDraft.mock.calls[0][0];
    expect(updateArgs.scheduledAt).toEqual(new Date('2026-12-20T08:00:00.000Z'));
    expect(updateArgs.scheduledOptions.pathname).toBe('future-post');
    expect(updateArgs.scheduledOptions.top).toBe(5);
    expect(updateArgs.scheduledOptions.password).toBeDefined();
    expect(updateArgs.scheduledOptions.password).not.toBe('plain-secret-password');
    expect(updateArgs.scheduleError).toBeNull();

    await provider.schedulePublish(35, { scheduledAt: null });
    const cancelArgs = structuredDataService.upsertDraft.mock.calls[1][0];
    expect(cancelArgs.scheduledAt).toBeNull();
    expect(cancelArgs.scheduledOptions).toBeNull();
    expect(cancelArgs.scheduleError).toBeNull();
  });

  it('merges existing scheduledOptions on time-only reschedule and clears explicit empty overrides', async () => {
    const existingScheduledDraft = {
      id: 36,
      title: 'Existing Scheduled Draft',
      category: 'Engineering',
      scheduledAt: new Date('2026-12-20T08:00:00.000Z'),
      scheduledOptions: {
        pathname: 'kept-slug',
        private: true,
        password: '$argon2id$v=19$m=65536,t=3,p=1$fakeSaltValueHere$fakeDigestValueHere',
        hidden: true,
        copyright: 'CC-BY',
        top: 9,
        hasPassword: true,
      },
    };
    const structuredDataService = {
      getDraftById: jest.fn().mockResolvedValue(existingScheduledDraft),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new DraftProvider(
      { getByPathName: jest.fn().mockResolvedValue(null) } as any,
      structuredDataService as any,
    );

    await provider.schedulePublish(36, { scheduledAt: '2026-12-21T09:00:00.000Z' });
    const timeOnlyOptions = structuredDataService.upsertDraft.mock.calls[0][0].scheduledOptions;
    expect(timeOnlyOptions).toEqual({
      pathname: 'kept-slug',
      private: true,
      password: '$argon2id$v=19$m=65536,t=3,p=1$fakeSaltValueHere$fakeDigestValueHere',
      hidden: true,
      copyright: 'CC-BY',
      top: 9,
    });
    expect(timeOnlyOptions).not.toHaveProperty('hasPassword');

    await provider.schedulePublish(36, {
      scheduledAt: '2026-12-22T09:00:00.000Z',
      private: false,
      pathname: '',
    });
    const clearedOptions = structuredDataService.upsertDraft.mock.calls[1][0].scheduledOptions;
    expect(clearedOptions.private).toBe(false);
    expect(clearedOptions).not.toHaveProperty('password');
    expect(clearedOptions).not.toHaveProperty('pathname');
  });

  it('retains saved scheduled password on immediate private publish and rejects passwordless private publish/schedule', async () => {
    const savedHash = '$argon2id$v=19$m=65536,t=3,p=1$fakeSaltValueHere$fakeDigestValueHere';
    const articleProvider = {
      create: jest.fn().mockResolvedValue({ id: 91, title: 'Published' }),
      getByPathName: jest.fn().mockResolvedValue(null),
    };
    const draftStore = new Map<number, any>([
      [
        40,
        {
          id: 40,
          title: 'Encrypted Scheduled Draft',
          content: 'Secret body',
          tags: [],
          category: 'Engineering',
          author: 'alice',
          scheduledAt: new Date('2026-12-20T08:00:00.000Z'),
          scheduledOptions: {
            private: true,
            password: savedHash,
            pathname: 'secret-scheduled',
          },
        },
      ],
      [
        41,
        {
          id: 41,
          title: 'Unprotected Draft',
          content: 'Plain body',
          tags: [],
          category: 'Engineering',
          author: 'alice',
        },
      ],
      [
        42,
        {
          id: 42,
          title: 'Draft In Private Category',
          content: 'Category protected body',
          tags: [],
          category: 'LockedCategory',
          author: 'alice',
        },
      ],
    ]);

    const structuredDataService = {
      getDraftById: jest.fn(async (id: number) => draftStore.get(id) || null),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
      getCategoriesByNames: jest.fn(async (names: string[]) =>
        names.includes('LockedCategory')
          ? [{ name: 'LockedCategory', private: true, password: 'category-password-hash' }]
          : [],
      ),
    };

    const provider = new DraftProvider(articleProvider as any, structuredDataService as any);

    await provider.publish(40, {
      private: true,
      password: undefined,
      pathname: 'secret-scheduled',
    } as any);
    expect(articleProvider.create).toHaveBeenCalledWith(
      expect.objectContaining({
        private: true,
        password: savedHash,
      }),
    );

    await expect(provider.publish(41, { private: true, password: '' } as any)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      provider.schedulePublish(41, {
        scheduledAt: '2026-12-20T08:00:00.000Z',
        private: true,
        password: '',
      }),
    ).rejects.toThrow(BadRequestException);

    await provider.publish(42, { private: true } as any);
    expect(articleProvider.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'LockedCategory',
        private: true,
      }),
    );
  });

  it('defaults contentFormat to markdown on create, validates format mutations, and preserves html on publish', async () => {
    const articleProvider = {
      create: jest.fn().mockResolvedValue({ id: 300, title: 'HTML Draft', contentFormat: 'html' }),
    };
    const structuredDataService = {
      upsertDraft: jest.fn().mockResolvedValue(undefined),
      getDraftById: jest.fn().mockResolvedValue({
        id: 77,
        title: 'HTML Draft',
        content: '<div>demo</div>',
        contentFormat: 'html',
        tags: ['canvas'],
        category: 'Demos',
        author: 'alice',
      }),
    };

    const provider = new DraftProvider(articleProvider as any, structuredDataService as any);
    provider.getNewId = jest.fn().mockResolvedValueOnce(76).mockResolvedValueOnce(77);
    provider.deleteById = jest.fn().mockResolvedValue(undefined);

    const createdMd = await provider.create({
      title: 'MD Draft',
      content: '# hi',
      category: 'Demos',
    } as any);
    expect(createdMd).toEqual(expect.objectContaining({ id: 76, contentFormat: 'markdown' }));

    const createdHtml = await provider.create({
      title: 'HTML Draft',
      content: '<div>demo</div>',
      contentFormat: 'html',
      category: 'Demos',
    } as any);
    expect(createdHtml).toEqual(expect.objectContaining({ id: 77, contentFormat: 'html' }));

    await expect(
      provider.create({
        title: 'Invalid Draft',
        content: 'oops',
        contentFormat: 'mdx',
        category: 'Demos',
      } as any),
    ).rejects.toThrow(BadRequestException);

    await expect(
      provider.updateById(77, { contentFormat: 'plaintext' } as any),
    ).rejects.toThrow(BadRequestException);

    await provider.updateById(77, { contentFormat: 'html', title: 'Updated HTML Draft' } as any);
    expect(structuredDataService.upsertDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 77, contentFormat: 'html', title: 'Updated HTML Draft' }),
    );

    await provider.publish(77, {});
    expect(articleProvider.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'HTML Draft',
        content: '<div>demo</div>',
        contentFormat: 'html',
        category: 'Demos',
      }),
    );

    await expect(
      provider.create({
        title: 'Bad Cover Draft',
        category: 'Demos',
        coverImage: 'data:text/html,xss',
      } as any),
    ).rejects.toThrow(BadRequestException);

    await expect(
      provider.updateById(77, { summary: 'x'.repeat(501) } as any),
    ).rejects.toThrow(BadRequestException);

    provider.getById = jest.fn().mockResolvedValue({
      id: 77,
      title: 'HTML Draft',
      content: '<div>demo</div>',
      contentFormat: 'html',
      tags: ['canvas'],
      category: 'Demos',
      author: 'alice',
      coverImage: '/static/img/draft-cover.png',
      summary: 'Draft gallery summary',
    } as any);
    await provider.publish(77, { summary: null } as any);
    expect(articleProvider.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        coverImage: '/static/img/draft-cover.png',
        summary: null,
      }),
    );
  });

  it('propagates ConflictException when structured upsertDraft detects a concurrent update', async () => {
    const structuredDataService = {
      getDraftById: jest.fn().mockResolvedValue({
        id: 80,
        title: 'Draft',
        content: 'old',
        updatedAt: '2026-12-28T10:00:00.000Z',
      }),
      upsertDraft: jest.fn().mockRejectedValue(new ConflictException('conflict')),
    };
    const provider = new DraftProvider({} as any, structuredDataService as any);

    await expect(
      provider.updateById(
        80,
        { content: 'stale' },
        { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(structuredDataService.upsertDraft).toHaveBeenCalledWith(
      expect.objectContaining({ id: 80, content: 'stale' }),
      { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
    );
  });

  it('runs conditional vanblog_drafts updates inside a single transaction and rolls back on conflict', async () => {
    const expectedUpdatedAt = '2026-12-28T10:00:00.000Z';
    const sqlLog: string[] = [];
    let checkedOut = 0;

    const txClient = {
      on: jest.fn(),
      removeListener: jest.fn(),
      release: jest.fn(() => {
        checkedOut -= 1;
      }),
      query: jest.fn(async (sql: string) => {
        const normalized = String(sql).trim();
        sqlLog.push(normalized);
        if (normalized.includes('FROM vanblog_drafts') && normalized.includes('WHERE id = $1')) {
          return {
            rows: [
              {
                id: 81,
                title: 'Atomic Draft',
                content: 'original',
                content_format: 'markdown',
                tags: [],
                deleted: false,
                created_at: expectedUpdatedAt,
                updated_at: '2026-12-28T10:05:00.000Z',
              },
            ],
          };
        }
        if (normalized.includes('UPDATE vanblog_drafts SET')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };

    const store = Object.create(PostgresStoreService.prototype) as PostgresStoreService;
    (store as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    (store as any).activeClientStorage = new AsyncLocalStorage();
    (store as any).ensureReady = jest.fn().mockResolvedValue(undefined);
    (store as any).pool = {
      connect: jest.fn(async () => {
        checkedOut += 1;
        if (checkedOut > 1) {
          throw new Error('Pool exhausted (poolMax=1)');
        }
        return txClient;
      }),
      query: jest.fn(async () => {
        throw new Error('Unexpected pool.query outside active transaction');
      }),
    };

    const structuredDataService = new StructuredDataService(store);
    (structuredDataService as any).initialized = true;
    const provider = new DraftProvider({} as any, structuredDataService);

    await expect(
      provider.updateById(81, { content: 'new body' }, { expectedUpdatedAt }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect((store as any).pool.connect).toHaveBeenCalledTimes(1);
    expect(sqlLog.filter((s) => s === 'BEGIN')).toHaveLength(1);
    expect(sqlLog.filter((s) => s === 'COMMIT')).toHaveLength(0);
    expect(sqlLog.filter((s) => s === 'ROLLBACK')).toHaveLength(1);
    expect(sqlLog.some((s) => s.includes('UPDATE vanblog_drafts SET'))).toBe(true);
    expect(txClient.release).toHaveBeenCalledWith(false);
  });
});
