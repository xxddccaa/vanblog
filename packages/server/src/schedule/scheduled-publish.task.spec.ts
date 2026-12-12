import { DraftProvider } from 'src/provider/draft/draft.provider';
import { ScheduledPublishTask } from './scheduled-publish.task';

describe('ScheduledPublishTask', () => {
  it('publishes due scheduled drafts, runs pipeline hooks, and triggers ISR refresh', async () => {
    const dueDraft = {
      id: 31,
      title: 'Scheduled Post',
      category: 'Engineering',
      scheduledAt: '2026-12-12T10:00:00.000Z',
      scheduledOptions: {
        pathname: 'scheduled-post',
        hidden: false,
        private: true,
        password: 'argon-hashed-password',
        hasPassword: true,
      },
    };
    const createdArticle = {
      id: 101,
      title: 'Scheduled Post',
      pathname: 'scheduled-post',
    };
    const draftProvider = {
      listDueScheduledDrafts: jest.fn().mockResolvedValue([dueDraft]),
      publishDueScheduledDraft: jest.fn(async (_id, _now, prepareOptions) => {
        const prepared = await prepareOptions(dueDraft.scheduledOptions);
        expect(prepared).toEqual(
          expect.objectContaining({
            pathname: 'scheduled-post',
            password: 'argon-hashed-password',
          }),
        );
        return { status: 'published' as const, article: createdArticle };
      }),
    };
    const articleProvider = {
      getByPathName: jest.fn().mockResolvedValue(null),
    };
    const isrProvider = {
      activeAll: jest.fn(),
      activeUrl: jest.fn(),
      activePath: jest.fn(),
    };
    const pipelineProvider = {
      dispatchEvent: jest.fn().mockResolvedValue([]),
    };

    const task = new ScheduledPublishTask(
      draftProvider as any,
      articleProvider as any,
      isrProvider as any,
      pipelineProvider as any,
    );

    const summary = await task.runScheduledPublishPass(new Date('2026-12-12T10:05:00.000Z'));

    expect(summary).toEqual({ skipped: false, published: 1, failed: 0 });
    expect(articleProvider.getByPathName).toHaveBeenCalledWith('scheduled-post', 'admin');
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith(
      'beforeUpdateArticle',
      expect.objectContaining({ pathname: 'scheduled-post' }),
    );
    expect(isrProvider.activeAll).toHaveBeenCalledWith(
      'Scheduled draft publish triggered ISR refresh',
    );
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith(
      'afterUpdateArticle',
      createdArticle,
    );
    expect(isrProvider.activeUrl).toHaveBeenCalledWith('/tag', false);
    expect(isrProvider.activePath).toHaveBeenCalledWith('tag');
  });

  it('records scheduleError when pathname collides with an existing article', async () => {
    const originalConsoleError = console.error;
    console.error = jest.fn();
    try {
      const store = new Map<number, any>([
        [
          32,
          {
            id: 32,
            title: 'Collision Draft',
            category: 'Engineering',
            scheduledAt: new Date('2026-12-12T09:00:00.000Z'),
            scheduledOptions: { pathname: 'taken-slug' },
          },
        ],
      ]);
      const draftProvider = new DraftProvider(
        {
          updateOne: jest.fn(async ({ id }: any, update: any) => {
            store.set(id, { ...store.get(id), ...update });
            return { acknowledged: true };
          }),
          findOne: jest.fn(({ id }: any) => ({
            lean: () => ({ exec: async () => store.get(id) }),
          })),
        } as any,
        { create: jest.fn(), getByPathName: jest.fn() } as any,
        {
          isInitialized: () => true,
          listDueScheduledDrafts: jest.fn(async () => [store.get(32)]),
          getDraftById: jest.fn(async (id: number) => store.get(id)),
          upsertDraft: jest.fn().mockResolvedValue(undefined),
        } as any,
      );
      const articleProvider = {
        getByPathName: jest.fn().mockResolvedValue({ id: 55, pathname: 'taken-slug' }),
      };

      const task = new ScheduledPublishTask(
        draftProvider,
        articleProvider as any,
        { activeAll: jest.fn(), activeUrl: jest.fn(), activePath: jest.fn() } as any,
        { dispatchEvent: jest.fn() } as any,
      );

      const summary = await task.runScheduledPublishPass(new Date('2026-12-12T10:05:00.000Z'));

      expect(summary).toEqual({ skipped: false, published: 0, failed: 1 });
      expect(store.get(32).scheduleError).toContain('taken-slug');
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('re-checks fresh schedule state per draft so mid-batch cancellation or rescheduling is respected', async () => {
    const store = new Map<number, any>([
      [
        1,
        {
          id: 1,
          title: 'Due First',
          content: 'first',
          category: 'Engineering',
          scheduledAt: new Date('2026-12-12T09:50:00.000Z'),
          scheduledOptions: { pathname: 'first-slug' },
        },
      ],
      [
        2,
        {
          id: 2,
          title: 'Cancelled Mid-Batch',
          content: 'second',
          category: 'Engineering',
          scheduledAt: new Date('2026-12-12T09:55:00.000Z'),
          scheduledOptions: { pathname: 'second-slug' },
        },
      ],
      [
        3,
        {
          id: 3,
          title: 'Rescheduled Mid-Batch',
          content: 'third',
          category: 'Engineering',
          scheduledAt: new Date('2026-12-12T09:58:00.000Z'),
          scheduledOptions: { pathname: 'third-slug' },
        },
      ],
    ]);
    let draftProvider!: DraftProvider;
    const createdArticles: any[] = [];
    const articleProvider = {
      getByPathName: jest.fn().mockResolvedValue(null),
      create: jest.fn(async (dto: any) => {
        if (dto.pathname === 'first-slug') {
          // Cancel #2 and push #3 into the future while #1 is publishing.
          await draftProvider.schedulePublish(2, { scheduledAt: null });
          await draftProvider.schedulePublish(3, {
            scheduledAt: '2026-12-13T10:00:00.000Z',
          });
        }
        const created = { id: createdArticles.length + 100, ...dto };
        createdArticles.push(created);
        return created;
      }),
    };
    const draftModel = {
      updateOne: jest.fn(async ({ id }: any, update: any) => {
        store.set(id, { ...store.get(id), ...update });
        return { acknowledged: true };
      }),
      findOne: jest.fn(({ id }: any) => ({
        lean: () => ({ exec: async () => store.get(id) }),
      })),
    };
    draftProvider = new DraftProvider(draftModel as any, articleProvider as any, {
      isInitialized: () => true,
      listDueScheduledDrafts: jest.fn(async () => [
        { ...store.get(1) },
        { ...store.get(2) },
        { ...store.get(3) },
      ]),
      getDraftById: jest.fn(async (id: number) => {
        const item = store.get(id);
        return item && !item.deleted ? { ...item } : null;
      }),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
    } as any);

    const task = new ScheduledPublishTask(
      draftProvider,
      articleProvider as any,
      { activeAll: jest.fn(), activeUrl: jest.fn(), activePath: jest.fn() } as any,
      { dispatchEvent: jest.fn().mockResolvedValue([]) } as any,
    );

    const summary = await task.runScheduledPublishPass(new Date('2026-12-12T10:05:00.000Z'));

    expect(summary).toEqual({ skipped: false, published: 1, failed: 0 });
    expect(createdArticles.map((a) => a.pathname)).toEqual(['first-slug']);
    expect(store.get(2).scheduledAt).toBeNull();
    expect(store.get(2).deleted).toBeFalsy();
    expect(store.get(3).scheduledAt).toEqual(new Date('2026-12-13T10:00:00.000Z'));
    expect(store.get(3).deleted).toBeFalsy();
  });

  it('skips concurrent cron executions while a pass is already running', async () => {
    let releaseFirstRun!: () => void;
    const waitGate = new Promise<void>((resolve) => {
      releaseFirstRun = resolve;
    });
    const draftProvider = {
      listDueScheduledDrafts: jest.fn().mockImplementation(async () => {
        await waitGate;
        return [];
      }),
      publish: jest.fn(),
      markScheduleError: jest.fn(),
    };

    const task = new ScheduledPublishTask(
      draftProvider as any,
      { getByPathName: jest.fn() } as any,
      { activeAll: jest.fn(), activeUrl: jest.fn(), activePath: jest.fn() } as any,
      { dispatchEvent: jest.fn() } as any,
    );

    const firstPass = task.runScheduledPublishPass();
    await Promise.resolve();
    const overlappingPass = await task.runScheduledPublishPass();
    expect(overlappingPass).toEqual({ skipped: true, published: 0, failed: 0 });

    releaseFirstRun();
    await expect(firstPass).resolves.toEqual({ skipped: false, published: 0, failed: 0 });
  });
});
