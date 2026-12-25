jest.mock('src/config', () => ({
  config: {
    demo: false,
  },
}));

import { HttpException, HttpStatus } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { AccessGuard } from 'src/provider/access/access.guard';
import { TokenGuard } from 'src/provider/auth/token.guard';
import { NavToolController } from './nav-tool.controller';

describe('NavToolController', () => {
  const createDeps = () => ({
    navToolProvider: {
      getToolsByCategory: jest.fn(),
      getToolsPaginated: jest.fn(),
      getAllTools: jest.fn(),
      getToolById: jest.fn(),
      createTool: jest.fn(),
      updateTool: jest.fn(),
      deleteTool: jest.fn(),
      updateToolsSort: jest.fn(),
    },
    isrProvider: {
      activeNav: jest.fn().mockResolvedValue(undefined),
      activeAll: jest.fn().mockResolvedValue(undefined),
    },
  });

  afterEach(() => {
    (config as any).demo = false;
    jest.clearAllMocks();
  });

  it('protects all routes with AdminGuard (jwt, TokenGuard, AccessGuard)', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, NavToolController);
    expect(guards).toHaveLength(3);
    expect(guards[1]).toBe(TokenGuard);
    expect(guards[2]).toBe(AccessGuard);
  });

  it('supports filtering by categoryId, pagination, and full list queries', async () => {
    const { navToolProvider, isrProvider } = createDeps();
    navToolProvider.getToolsByCategory.mockResolvedValue([{ _id: 't1', categoryId: 'c1' }]);
    navToolProvider.getToolsPaginated.mockResolvedValue({ tools: [{ _id: 't2' }], total: 1 });
    navToolProvider.getAllTools.mockResolvedValue([{ _id: 't3' }]);
    const controller = new NavToolController(navToolProvider as any, isrProvider as any);

    await expect(controller.getAllTools('1', '10', 'c1')).resolves.toEqual({
      statusCode: 200,
      data: [{ _id: 't1', categoryId: 'c1' }],
    });
    expect(navToolProvider.getToolsByCategory).toHaveBeenCalledWith('c1');

    await expect(controller.getAllTools('2', '5')).resolves.toEqual({
      statusCode: 200,
      data: { tools: [{ _id: 't2' }], total: 1 },
    });
    expect(navToolProvider.getToolsPaginated).toHaveBeenCalledWith(2, 5);

    await expect(controller.getAllTools()).resolves.toEqual({
      statusCode: 200,
      data: [{ _id: 't3' }],
    });

    navToolProvider.getAllTools.mockRejectedValueOnce(new Error('query failed'));
    await expect(controller.getAllTools()).rejects.toMatchObject({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'query failed',
    });
  });

  it('returns a tool by id and throws when missing', async () => {
    const { navToolProvider, isrProvider } = createDeps();
    navToolProvider.getToolById.mockResolvedValueOnce({ _id: 't1', name: 'Git' });
    const controller = new NavToolController(navToolProvider as any, isrProvider as any);

    await expect(controller.getToolById('t1')).resolves.toEqual({
      statusCode: 200,
      data: { _id: 't1', name: 'Git' },
    });

    navToolProvider.getToolById.mockResolvedValueOnce(null);
    await expect(controller.getToolById('missing')).rejects.toThrow(HttpException);
  });

  it('triggers targeted activeNav instead of activeAll on create, update, delete, and sort', async () => {
    const { navToolProvider, isrProvider } = createDeps();
    navToolProvider.createTool.mockResolvedValue({ _id: 't1', name: 'Git' });
    navToolProvider.updateTool.mockResolvedValue({ _id: 't1', name: 'GitHub' });
    navToolProvider.deleteTool.mockResolvedValue(undefined);
    navToolProvider.updateToolsSort.mockResolvedValue(undefined);
    const controller = new NavToolController(navToolProvider as any, isrProvider as any);

    await expect(
      controller.createTool({ name: 'Git', url: 'https://git-scm.com', categoryId: 'c1' }),
    ).resolves.toMatchObject({
      statusCode: 200,
      data: { _id: 't1', name: 'Git' },
    });
    await expect(controller.updateTool('t1', { name: 'GitHub' })).resolves.toMatchObject({
      statusCode: 200,
      data: { _id: 't1', name: 'GitHub' },
    });
    await expect(controller.deleteTool('t1')).resolves.toMatchObject({ statusCode: 200 });
    await expect(
      controller.updateToolsSort({ tools: [{ id: 't1', sort: 1 }] }),
    ).resolves.toMatchObject({ statusCode: 200 });

    expect(isrProvider.activeNav).toHaveBeenCalledTimes(4);
    expect(isrProvider.activeAll).not.toHaveBeenCalled();
  });

  it('blocks mutations in demo mode without calling provider or ISR', async () => {
    (config as any).demo = true;
    const { navToolProvider, isrProvider } = createDeps();
    const controller = new NavToolController(navToolProvider as any, isrProvider as any);

    await expect(
      controller.createTool({ name: 'Git', url: 'https://git-scm.com', categoryId: 'c1' }),
    ).resolves.toMatchObject({ statusCode: 401 });
    await expect(controller.updateTool('t1', { name: 'Git' })).resolves.toMatchObject({
      statusCode: 401,
    });
    await expect(controller.deleteTool('t1')).resolves.toMatchObject({ statusCode: 401 });
    await expect(
      controller.updateToolsSort({ tools: [{ id: 't1', sort: 1 }] }),
    ).resolves.toMatchObject({ statusCode: 401 });

    expect(navToolProvider.createTool).not.toHaveBeenCalled();
    expect(navToolProvider.updateTool).not.toHaveBeenCalled();
    expect(navToolProvider.deleteTool).not.toHaveBeenCalled();
    expect(navToolProvider.updateToolsSort).not.toHaveBeenCalled();
    expect(isrProvider.activeNav).not.toHaveBeenCalled();
  });

  it('returns 400 and skips activeNav when mutation provider calls fail', async () => {
    const { navToolProvider, isrProvider } = createDeps();
    navToolProvider.createTool.mockRejectedValue(new Error('invalid url'));
    navToolProvider.updateTool.mockRejectedValue(new Error('not found'));
    navToolProvider.deleteTool.mockRejectedValue(new Error('delete error'));
    navToolProvider.updateToolsSort.mockRejectedValue(new Error('sort error'));
    const controller = new NavToolController(navToolProvider as any, isrProvider as any);

    await expect(
      controller.createTool({ name: 'Bad', url: 'invalid', categoryId: 'c1' }),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'invalid url',
    });
    await expect(controller.updateTool('t1', { name: 'Bad' })).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'not found',
    });
    await expect(controller.deleteTool('t1')).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'delete error',
    });
    await expect(
      controller.updateToolsSort({ tools: [{ id: 't1', sort: 1 }] }),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'sort error',
    });
    expect(isrProvider.activeNav).not.toHaveBeenCalled();
  });
});
