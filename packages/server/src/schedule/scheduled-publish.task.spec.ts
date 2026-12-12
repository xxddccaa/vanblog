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
      publish: jest.fn().mockResolvedValue(createdArticle),
      markScheduleError: jest.fn(),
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
      expect.not.objectContaining({ hasPassword: true }),
    );
    expect(draftProvider.publish).toHaveBeenCalledWith(
      31,
      expect.objectContaining({
        pathname: 'scheduled-post',
        password: 'argon-hashed-password',
      }),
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
    expect(draftProvider.markScheduleError).not.toHaveBeenCalled();
  });

  it('records scheduleError when pathname collides with an existing article', async () => {
    const originalConsoleError = console.error;
    console.error = jest.fn();
    try {
      const draftProvider = {
        listDueScheduledDrafts: jest.fn().mockResolvedValue([
          {
            id: 32,
            title: 'Collision Draft',
            category: 'Engineering',
            scheduledOptions: { pathname: 'taken-slug' },
          },
        ]),
        publish: jest.fn(),
        markScheduleError: jest.fn().mockResolvedValue({}),
      };
      const articleProvider = {
        getByPathName: jest.fn().mockResolvedValue({ id: 55, pathname: 'taken-slug' }),
      };

      const task = new ScheduledPublishTask(
        draftProvider as any,
        articleProvider as any,
        { activeAll: jest.fn(), activeUrl: jest.fn(), activePath: jest.fn() } as any,
        { dispatchEvent: jest.fn() } as any,
      );

      const summary = await task.runScheduledPublishPass(new Date('2026-12-12T10:05:00.000Z'));

      expect(summary).toEqual({ skipped: false, published: 0, failed: 1 });
      expect(draftProvider.publish).not.toHaveBeenCalled();
      expect(draftProvider.markScheduleError).toHaveBeenCalledWith(
        32,
        expect.stringContaining('taken-slug'),
      );
    } finally {
      console.error = originalConsoleError;
    }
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
