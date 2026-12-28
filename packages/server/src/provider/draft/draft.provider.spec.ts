import { BadRequestException, ConflictException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createStorageModel } from 'src/storage/collection-model';
import { PostgresStoreService } from 'src/storage/postgres-store.service';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { DraftProvider } from './draft.provider';

describe('DraftProvider', () => {
  it('imports drafts incrementally without rebuilding the structured draft table', async () => {
    const provider = new DraftProvider(
      {} as any,
      {} as any,
      {
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );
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

  it('returns no drafts for blank searches without triggering a collection scan', async () => {
    const draftModel = {
      find: jest.fn(),
    };
    const provider = new DraftProvider(
      draftModel as any,
      {} as any,
      {
        searchDrafts: jest.fn().mockResolvedValue([]),
        isInitialized: jest.fn().mockReturnValue(false),
      } as any,
    );

    const result = await provider.searchByString('   ');

    expect(result).toEqual([]);
    expect(draftModel.find).not.toHaveBeenCalled();
  });

  it('publishes drafts even when the content does not include a more marker', async () => {
    const articleProvider = {
      create: jest.fn().mockResolvedValue({ id: 22, title: 'Published draft' }),
    };
    const provider = new DraftProvider({} as any, articleProvider as any, {} as any);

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
    const updateOne = jest.fn().mockResolvedValue({ acknowledged: true });
    const latestDraft = {
      id: 35,
      title: 'Draft To Schedule',
      category: 'Engineering',
      scheduledAt: new Date('2026-12-20T08:00:00.000Z'),
      scheduledOptions: { pathname: 'future-post', private: true, password: 'hashed-pw' },
      scheduleError: null,
    };
    const draftModel = {
      updateOne,
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(latestDraft),
        }),
      }),
    };
    const articleProvider = {
      getByPathName: jest.fn().mockResolvedValue(null),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getDraftById: jest.fn().mockResolvedValue({
        id: 35,
        title: 'Draft To Schedule',
        category: 'Engineering',
      }),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new DraftProvider(
      draftModel as any,
      articleProvider as any,
      structuredDataService as any,
    );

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

    const updateArgs = updateOne.mock.calls[0][1];
    expect(updateArgs.scheduledAt).toEqual(new Date('2026-12-20T08:00:00.000Z'));
    expect(updateArgs.scheduledOptions.pathname).toBe('future-post');
    expect(updateArgs.scheduledOptions.top).toBe(5);
    expect(updateArgs.scheduledOptions.password).toBeDefined();
    expect(updateArgs.scheduledOptions.password).not.toBe('plain-secret-password');
    expect(updateArgs.scheduleError).toBeNull();

    await provider.schedulePublish(35, { scheduledAt: null });
    const cancelArgs = updateOne.mock.calls[1][1];
    expect(cancelArgs.scheduledAt).toBeNull();
    expect(cancelArgs.scheduledOptions).toBeNull();
    expect(cancelArgs.scheduleError).toBeNull();
  });

  it('merges existing scheduledOptions on time-only reschedule and clears explicit empty overrides', async () => {
    const updateOne = jest.fn().mockResolvedValue({ acknowledged: true });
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
    const draftModel = {
      updateOne,
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(existingScheduledDraft),
        }),
      }),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getDraftById: jest.fn().mockResolvedValue(existingScheduledDraft),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new DraftProvider(
      draftModel as any,
      { getByPathName: jest.fn().mockResolvedValue(null) } as any,
      structuredDataService as any,
    );

    await provider.schedulePublish(36, { scheduledAt: '2026-12-21T09:00:00.000Z' });
    const timeOnlyOptions = updateOne.mock.calls[0][1].scheduledOptions;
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
    const clearedOptions = updateOne.mock.calls[1][1].scheduledOptions;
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
      isInitialized: jest.fn().mockReturnValue(true),
      getDraftById: jest.fn(async (id: number) => draftStore.get(id) || null),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
      getCategoriesByNames: jest.fn(async (names: string[]) =>
        names.includes('LockedCategory')
          ? [{ name: 'LockedCategory', private: true, password: 'category-password-hash' }]
          : [],
      ),
    };
    const draftModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(null),
        }),
      }),
    };

    const provider = new DraftProvider(
      draftModel as any,
      articleProvider as any,
      structuredDataService as any,
    );

    // Scheduled private draft published immediately with blank password must retain saved hash.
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

    // Private immediate or scheduled publish without any article/category password is rejected.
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

    // Category-level password satisfies private publish requirement.
    await provider.publish(42, { private: true } as any);
    expect(articleProvider.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'LockedCategory',
        private: true,
      }),
    );
  });

  it('defaults contentFormat to markdown on create, validates format mutations, and preserves html on publish', async () => {
    const savedPayloads: any[] = [];
    function MockDraftModel(this: any, payload: any) {
      savedPayloads.push(payload);
      this.id = 0;
      this.save = async () => ({
        ...payload,
        id: this.id,
        toObject: () => ({ ...payload, id: this.id }),
      });
    }
    MockDraftModel.updateOne = jest.fn().mockResolvedValue({ acknowledged: true });
    MockDraftModel.findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockImplementation(async () => ({
          id: 77,
          title: 'HTML Draft',
          content: '<div>demo</div>',
          contentFormat: 'html',
        })),
      }),
    });

    const articleProvider = {
      create: jest.fn().mockResolvedValue({ id: 300, title: 'HTML Draft', contentFormat: 'html' }),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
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

    const provider = new DraftProvider(
      MockDraftModel as any,
      articleProvider as any,
      structuredDataService as any,
    );
    provider.getNewId = jest.fn().mockResolvedValueOnce(76).mockResolvedValueOnce(77);
    provider.deleteById = jest.fn().mockResolvedValue(undefined);

    const createdMd = await provider.create({
      title: 'MD Draft',
      content: '# hi',
      category: 'Demos',
    } as any);
    expect(savedPayloads[0].contentFormat).toBe('markdown');
    expect(createdMd).toEqual(expect.objectContaining({ id: 76, contentFormat: 'markdown' }));

    const createdHtml = await provider.create({
      title: 'HTML Draft',
      content: '<div>demo</div>',
      contentFormat: 'html',
      category: 'Demos',
    } as any);
    expect(savedPayloads[1].contentFormat).toBe('html');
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
    expect(MockDraftModel.updateOne).toHaveBeenCalledWith(
      { id: 77 },
      expect.objectContaining({ contentFormat: 'html', title: 'Updated HTML Draft' }),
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

    // coverImage & summary validate on create/update and flow cleanly through publish().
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

  it('aborts compatibility model write when structured upsertDraft throws ConflictException', async () => {
    const updateOne = jest.fn();
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getDraftById: jest.fn().mockResolvedValue({
        id: 80,
        title: 'Draft',
        content: 'old',
        updatedAt: '2026-12-28T10:00:00.000Z',
      }),
      upsertDraft: jest.fn().mockRejectedValue(new ConflictException('conflict')),
    };
    const provider = new DraftProvider(
      { updateOne } as any,
      {} as any,
      structuredDataService as any,
    );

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
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('rolls back vanblog_drafts update inside a single transaction when draftModel.updateOne fails', async () => {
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
                updated_at: expectedUpdatedAt,
              },
            ],
          };
        }
        if (normalized.includes('UPDATE vanblog_drafts SET')) {
          return { rows: [{ id: 81 }], rowCount: 1 };
        }
        if (normalized.includes('FROM vanblog_records')) {
          throw new Error('record store write failed');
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
    const draftModel = createStorageModel<any>('drafts', store);
    const provider = new DraftProvider(draftModel, {} as any, structuredDataService);

    await expect(
      provider.updateById(81, { content: 'new body' }, { expectedUpdatedAt }),
    ).rejects.toThrow('record store write failed');

    expect((store as any).pool.connect).toHaveBeenCalledTimes(1);
    expect(sqlLog.filter((s) => s === 'BEGIN')).toHaveLength(1);
    expect(sqlLog.filter((s) => s === 'COMMIT')).toHaveLength(0);
    expect(sqlLog.filter((s) => s === 'ROLLBACK')).toHaveLength(1);
    expect(sqlLog.some((s) => s.includes('UPDATE vanblog_drafts SET'))).toBe(true);
    expect(sqlLog.some((s) => s.includes('FROM vanblog_records'))).toBe(true);
    expect(txClient.release).toHaveBeenCalledWith(false);
  });
});
