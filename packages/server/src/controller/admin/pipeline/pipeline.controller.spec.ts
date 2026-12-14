import { ForbiddenException } from '@nestjs/common';
import { PipelineController } from './pipeline.controller';

describe('PipelineController', () => {
  const createController = (overrides: Record<string, any> = {}) => {
    const pipelineProvider = {
      getPipelineById: jest.fn().mockResolvedValue({ id: 3, name: 'pipe', enabled: false }),
      updatePipelineById: jest.fn().mockResolvedValue({ id: 3, name: 'updated pipe' }),
      deletePipelineById: jest.fn().mockResolvedValue({ acknowledged: true }),
      triggerById: jest.fn().mockResolvedValue({ ok: true }),
      getAll: jest.fn().mockResolvedValue([]),
      createPipeline: jest.fn().mockResolvedValue({ id: 3 }),
      ...overrides.pipelineProvider,
    };

    return {
      controller: new PipelineController(pipelineProvider as any),
      pipelineProvider,
    };
  };

  it('updates a pipeline when the route param is a string id', async () => {
    const { controller, pipelineProvider } = createController();

    const result = await controller.updatePipelineById('3', {
      name: 'updated pipe',
    } as any);

    expect(result).toEqual({
      statusCode: 200,
      data: { id: 3, name: 'updated pipe' },
    });
    expect(pipelineProvider.updatePipelineById).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ name: 'updated pipe' }),
    );
  });

  it('rejects invalid pipeline ids before touching the provider', async () => {
    const { controller, pipelineProvider } = createController();

    const result = await controller.getPipelineById('abc');

    expect(result).toEqual({
      statusCode: 400,
      message: '流水线 ID 无效',
    });
    expect(pipelineProvider.getPipelineById).not.toHaveBeenCalled();
  });

  it('restricts scoped API tokens to disabled pipeline drafts on create and update', async () => {
    const { controller, pipelineProvider } = createController();
    const scopedReq = {
      user: { tokenType: 'api', scopes: ['pipeline:draft'] },
    } as any;

    await expect(
      controller.createPipeline(
        {
          name: 'draft-pipe',
          enabled: true,
          eventName: 'afterUpdateArticle',
          script: 'console.log(1)',
        },
        scopedReq,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(pipelineProvider.createPipeline).not.toHaveBeenCalled();

    await expect(
      controller.createPipeline(
        {
          id: 1,
          deleted: true,
          name: 'draft-pipe',
          enabled: false,
          eventName: 'afterUpdateArticle',
          script: 'console.log(1)',
        } as any,
        scopedReq,
      ),
    ).resolves.toEqual({ statusCode: 200, data: { id: 3 } });
    expect(pipelineProvider.createPipeline).toHaveBeenCalledWith({
      name: 'draft-pipe',
      description: undefined,
      eventName: 'afterUpdateArticle',
      script: 'console.log(1)',
      enabled: false,
    });

    await expect(
      controller.updatePipelineById('3', { enabled: true } as any, scopedReq),
    ).rejects.toThrow(ForbiddenException);
    expect(pipelineProvider.updatePipelineById).not.toHaveBeenCalled();

    await expect(
      controller.updatePipelineById('3', { name: 'draft-v2', enabled: false } as any, scopedReq),
    ).resolves.toEqual({ statusCode: 200, data: { id: 3, name: 'updated pipe' } });
    expect(pipelineProvider.updatePipelineById).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ name: 'draft-v2', enabled: false }),
    );

    await expect(
      controller.updatePipelineById('3', { script: 'console.log(2)' } as any, scopedReq),
    ).resolves.toEqual({ statusCode: 200, data: { id: 3, name: 'updated pipe' } });
    expect(pipelineProvider.updatePipelineById).toHaveBeenLastCalledWith(
      3,
      expect.objectContaining({ script: 'console.log(2)', enabled: false }),
    );

    pipelineProvider.getPipelineById.mockResolvedValueOnce({ id: 3, name: 'live', enabled: true });
    pipelineProvider.updatePipelineById.mockClear();
    await expect(
      controller.updatePipelineById('3', { script: 'console.log(3)' } as any, scopedReq),
    ).rejects.toThrow(ForbiddenException);
    expect(pipelineProvider.updatePipelineById).not.toHaveBeenCalled();
  });

  it('still allows admin:full API tokens to create or update enabled pipelines', async () => {
    const { controller, pipelineProvider } = createController();
    const fullReq = {
      user: { tokenType: 'api', scopes: ['admin:full'] },
    } as any;

    await expect(
      controller.createPipeline(
        {
          name: 'enabled-pipe',
          enabled: true,
          eventName: 'afterUpdateArticle',
          script: 'console.log(1)',
        },
        fullReq,
      ),
    ).resolves.toEqual({ statusCode: 200, data: { id: 3 } });
    expect(pipelineProvider.createPipeline).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'enabled-pipe', enabled: true }),
    );
  });
});
