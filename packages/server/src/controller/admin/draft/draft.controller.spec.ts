import { ConflictException } from '@nestjs/common';
import { DraftController } from './draft.controller';

describe('DraftController', () => {
  const originalSetTimeout = global.setTimeout;

  beforeEach(() => {
    jest.spyOn(global, 'setTimeout').mockImplementation(((handler: TimerHandler) => {
      if (typeof handler === 'function') {
        void handler();
      }
      return 0 as any;
    }) as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    global.setTimeout = originalSetTimeout;
  });

  const createController = (overrides: Record<string, any> = {}) => {
    const draftProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, drafts: [] }),
      updateById: jest
        .fn()
        .mockResolvedValue({ acknowledged: true, matchedCount: 1, modifiedCount: 1 }),
      findById: jest.fn().mockResolvedValue({ id: 80, title: 'draft title' }),
      deleteById: jest.fn().mockResolvedValue({ acknowledged: true }),
      publish: jest.fn().mockResolvedValue({ id: 81, pathname: 'draft-post' }),
      ...overrides.draftProvider,
    };
    const articleProvider = {
      getByPathName: jest.fn().mockResolvedValue(null),
      ...overrides.articleProvider,
    };
    const isrProvider = {
      activeAll: jest.fn(),
      activeUrl: jest.fn(),
      activePath: jest.fn(),
      ...overrides.isrProvider,
    };
    const pipelineProvider = {
      dispatchEvent: jest.fn().mockResolvedValue([]),
      ...overrides.pipelineProvider,
    };
    const searchIndexProvider = {
      generateSearchIndex: jest.fn(),
      syncSource: jest.fn().mockResolvedValue(undefined),
      deleteSource: jest.fn().mockResolvedValue(undefined),
      ...overrides.searchIndexProvider,
    };

    return {
      controller: new DraftController(
        draftProvider as any,
        articleProvider as any,
        isrProvider as any,
        pipelineProvider as any,
        {} as any,
        searchIndexProvider as any,
      ),
      draftProvider,
      articleProvider,
      isrProvider,
      pipelineProvider,
      searchIndexProvider,
    };
  };

  it('clamps oversized admin draft pagination before querying the provider', async () => {
    const { controller, draftProvider } = createController();

    await controller.getByOption('0' as any, '999' as any, false as any);

    expect(draftProvider.getByOption).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        pageSize: 100,
      }),
    );
  });

  it('updates a draft when the route param is a string id', async () => {
    const { controller, draftProvider, pipelineProvider, searchIndexProvider } = createController();

    const result = await controller.update(
      '80' as any,
      {
        content: 'updated content',
      } as any,
    );

    expect(result).toEqual({
      statusCode: 200,
      data: { acknowledged: true, matchedCount: 1, modifiedCount: 1 },
    });
    expect(draftProvider.updateById).toHaveBeenCalledWith(
      80,
      expect.objectContaining({ content: 'updated content' }),
    );
    expect(draftProvider.findById).toHaveBeenCalledWith(80);
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith(
      'afterUpdateDraft',
      expect.objectContaining({ id: 80 }),
    );
    expect(searchIndexProvider.syncSource).toHaveBeenCalledWith('draft', 80, 'draft update');
  });

  it('publishes drafts without rebuilding tags again and only refreshes tag pages', async () => {
    const { controller, draftProvider, articleProvider, isrProvider, pipelineProvider } =
      createController();

    const result = await controller.publish(
      '80' as any,
      {
        pathname: 'draft-post',
      } as any,
    );

    expect(result).toEqual({
      statusCode: 200,
      data: { id: 81, pathname: 'draft-post' },
    });
    expect(articleProvider.getByPathName).toHaveBeenCalledWith('draft-post', 'admin');
    expect(draftProvider.publish).toHaveBeenCalledWith(80, expect.objectContaining({
      pathname: 'draft-post',
    }));
    expect(isrProvider.activeAll).toHaveBeenCalledWith('发布草稿触发增量渲染！');
    expect(isrProvider.activeUrl).toHaveBeenCalledWith('/tag', false);
    expect(isrProvider.activePath).toHaveBeenCalledWith('tag');
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith(
      'afterUpdateArticle',
      expect.objectContaining({ id: 81 }),
    );
  });

  it('strips password from published article responses for API tokens and collaborators', async () => {
    const { controller } = createController({
      draftProvider: {
        publish: jest.fn().mockResolvedValue({
          id: 82,
          pathname: 'secret-post',
          private: true,
          password: 'hashed-password',
        }),
      },
    });

    const apiRes = await controller.publish(
      '80' as any,
      { pathname: 'secret-post', private: true, password: 'plain' } as any,
      { user: { id: 0, tokenType: 'api', scopes: ['content:write'] } } as any,
    );
    expect(apiRes.data).not.toHaveProperty('password');

    const sessionRes = await controller.publish(
      '80' as any,
      { pathname: 'secret-post', private: true, password: 'plain' } as any,
      { user: { id: 0, type: 'admin' } } as any,
    );
    expect(sessionRes.data).toHaveProperty('password', 'hashed-password');
  });

  it('schedules a draft and strips hashed password from response payload', async () => {
    const { controller, draftProvider } = createController({
      draftProvider: {
        schedulePublish: jest.fn().mockResolvedValue({
          id: 80,
          title: 'draft title',
          scheduledAt: '2026-12-20T08:00:00.000Z',
          scheduledOptions: {
            pathname: 'future-post',
            private: true,
            password: 'hashed-password-value',
          },
        }),
      },
    });

    const result = await controller.schedulePublish(
      '80' as any,
      {
        scheduledAt: '2026-12-20T08:00:00.000Z',
        pathname: 'future-post',
        private: true,
        password: 'plain',
      } as any,
    );

    expect(draftProvider.schedulePublish).toHaveBeenCalledWith(
      80,
      expect.objectContaining({ pathname: 'future-post' }),
    );
    expect(result).toEqual({
      statusCode: 200,
      data: {
        id: 80,
        title: 'draft title',
        scheduledAt: '2026-12-20T08:00:00.000Z',
        scheduledOptions: {
          pathname: 'future-post',
          private: true,
          hasPassword: true,
        },
      },
    });
  });

  it('rejects converting single-file HTML drafts into private documents and preserves the original draft', async () => {
    const deleteById = jest.fn();
    const docCreate = jest.fn();
    const { controller } = createController({
      draftProvider: {
        getById: jest.fn().mockResolvedValue({
          id: 88,
          title: 'HTML Prototype Draft',
          content: '<canvas id="app"></canvas>',
          contentFormat: 'html',
        }),
        deleteById,
      },
      documentProvider: {
        create: docCreate,
      },
    });

    const result = await controller.convertToDocument('88' as any, { libraryId: 1 });
    expect(result).toEqual({
      statusCode: 400,
      message: 'Single-file HTML drafts cannot be converted to private documents',
    });
    expect(docCreate).not.toHaveBeenCalled();
    expect(deleteById).not.toHaveBeenCalled();
  });

  it('allows draft update and strips expectedUpdatedAt when timestamp matches', async () => {
    const updatedAt = '2026-12-25T10:00:00.000Z';
    const { controller, draftProvider, pipelineProvider } = createController({
      draftProvider: {
        findById: jest.fn().mockResolvedValue({ id: 80, title: 'draft title', updatedAt }),
      },
    });
    const res = { status: jest.fn() };

    const result = await controller.update(
      '80' as any,
      {
        content: 'updated draft content',
        expectedUpdatedAt: updatedAt,
      } as any,
      res as any,
    );

    expect(result).toEqual({
      statusCode: 200,
      data: { acknowledged: true, matchedCount: 1, modifiedCount: 1 },
    });
    expect(res.status).not.toHaveBeenCalled();
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith('beforeUpdateDraft', {
      content: 'updated draft content',
    });
    expect(draftProvider.updateById).toHaveBeenCalledWith(
      80,
      { content: 'updated draft content' },
      { expectedUpdatedAt: updatedAt },
    );
  });

  it('returns 409 when updateById detects a concurrent draft write race', async () => {
    const updatedAt = '2026-12-25T10:00:00.000Z';
    const racedUpdatedAt = '2026-12-25T11:00:00.000Z';
    const { controller, draftProvider, pipelineProvider, searchIndexProvider } = createController({
      draftProvider: {
        findById: jest.fn().mockResolvedValue({ id: 80, title: 'draft title', updatedAt }),
        updateById: jest.fn().mockRejectedValue(
          new ConflictException({
            statusCode: 409,
            message: 'Draft was modified by another session',
            data: { updatedAt: racedUpdatedAt },
          }),
        ),
      },
    });
    const res = { status: jest.fn() };

    const result = await controller.update(
      '80' as any,
      { content: 'stale draft content', expectedUpdatedAt: updatedAt } as any,
      res as any,
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(result).toEqual({
      statusCode: 409,
      message: 'Draft was modified by another session',
      data: { updatedAt: racedUpdatedAt },
    });
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(searchIndexProvider.syncSource).not.toHaveBeenCalled();
    expect(draftProvider.findById).toHaveBeenCalledTimes(1);
  });

  it('returns 409 conflict without mutating when draft expectedUpdatedAt mismatches', async () => {
    const serverUpdatedAt = '2026-12-25T12:00:00.000Z';
    const { controller, draftProvider, pipelineProvider, searchIndexProvider } = createController({
      draftProvider: {
        findById: jest.fn().mockResolvedValue({
          id: 80,
          title: 'draft title',
          updatedAt: serverUpdatedAt,
        }),
      },
    });
    const res = { status: jest.fn() };

    const result = await controller.update(
      '80' as any,
      {
        content: 'stale draft content',
        expectedUpdatedAt: '2026-12-25T10:00:00.000Z',
      } as any,
      res as any,
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(result).toEqual({
      statusCode: 409,
      message: 'Draft was modified by another session',
      data: {
        updatedAt: serverUpdatedAt,
      },
    });
    expect(pipelineProvider.dispatchEvent).not.toHaveBeenCalled();
    expect(draftProvider.updateById).not.toHaveBeenCalled();
    expect(searchIndexProvider.syncSource).not.toHaveBeenCalled();
  });

  it('returns 400 when draft expectedUpdatedAt is not a valid timestamp', async () => {
    const { controller, draftProvider, pipelineProvider } = createController();
    const res = { status: jest.fn() };

    const result = await controller.update(
      '80' as any,
      {
        content: 'edited draft',
        expectedUpdatedAt: 'invalid-ts',
      } as any,
      res as any,
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(result).toEqual({
      statusCode: 400,
      message: 'Invalid expectedUpdatedAt timestamp',
    });
    expect(draftProvider.findById).not.toHaveBeenCalled();
    expect(pipelineProvider.dispatchEvent).not.toHaveBeenCalled();
    expect(draftProvider.updateById).not.toHaveBeenCalled();
  });
});
