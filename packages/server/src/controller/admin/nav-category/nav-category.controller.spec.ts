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
import { NavCategoryController } from './nav-category.controller';

describe('NavCategoryController', () => {
  const createDeps = () => ({
    navCategoryProvider: {
      getCategoriesPaginated: jest.fn(),
      getAllCategories: jest.fn(),
      getCategoryById: jest.fn(),
      createCategory: jest.fn(),
      updateCategory: jest.fn(),
      deleteCategory: jest.fn(),
      updateCategoriesSort: jest.fn(),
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
    const guards = Reflect.getMetadata(GUARDS_METADATA, NavCategoryController);
    expect(guards).toHaveLength(3);
    expect(guards[1]).toBe(TokenGuard);
    expect(guards[2]).toBe(AccessGuard);
  });

  it('lists all or paginated categories and wraps errors as 500', async () => {
    const { navCategoryProvider, isrProvider } = createDeps();
    navCategoryProvider.getAllCategories.mockResolvedValue([{ _id: 'c1', name: 'Dev' }]);
    navCategoryProvider.getCategoriesPaginated.mockResolvedValue({
      categories: [{ _id: 'c1' }],
      total: 1,
    });
    const controller = new NavCategoryController(navCategoryProvider as any, isrProvider as any);

    await expect(controller.getAllCategories()).resolves.toEqual({
      statusCode: 200,
      data: [{ _id: 'c1', name: 'Dev' }],
    });
    await expect(controller.getAllCategories('2', '10')).resolves.toEqual({
      statusCode: 200,
      data: { categories: [{ _id: 'c1' }], total: 1 },
    });
    expect(navCategoryProvider.getCategoriesPaginated).toHaveBeenCalledWith(2, 10);

    navCategoryProvider.getAllCategories.mockRejectedValueOnce(new Error('db down'));
    await expect(controller.getAllCategories()).rejects.toMatchObject({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'db down',
    });
  });

  it('returns a category by id and throws when missing', async () => {
    const { navCategoryProvider, isrProvider } = createDeps();
    navCategoryProvider.getCategoryById.mockResolvedValueOnce({ _id: 'c1', name: 'Dev' });
    const controller = new NavCategoryController(navCategoryProvider as any, isrProvider as any);

    await expect(controller.getCategoryById('c1')).resolves.toEqual({
      statusCode: 200,
      data: { _id: 'c1', name: 'Dev' },
    });

    navCategoryProvider.getCategoryById.mockResolvedValueOnce(null);
    await expect(controller.getCategoryById('missing')).rejects.toThrow(HttpException);
  });

  it('triggers targeted activeNav instead of activeAll on create, update, delete, and sort', async () => {
    const { navCategoryProvider, isrProvider } = createDeps();
    navCategoryProvider.createCategory.mockResolvedValue({ _id: 'c1', name: 'Dev' });
    navCategoryProvider.updateCategory.mockResolvedValue({ _id: 'c1', name: 'Tools' });
    navCategoryProvider.deleteCategory.mockResolvedValue(undefined);
    navCategoryProvider.updateCategoriesSort.mockResolvedValue(undefined);
    const controller = new NavCategoryController(navCategoryProvider as any, isrProvider as any);

    await expect(controller.createCategory({ name: 'Dev' })).resolves.toMatchObject({
      statusCode: 200,
      data: { _id: 'c1', name: 'Dev' },
    });
    await expect(controller.updateCategory('c1', { name: 'Tools' })).resolves.toMatchObject({
      statusCode: 200,
      data: { _id: 'c1', name: 'Tools' },
    });
    await expect(controller.deleteCategory('c1')).resolves.toMatchObject({ statusCode: 200 });
    await expect(
      controller.updateCategoriesSort({ categories: [{ id: 'c1', sort: 1 }] }),
    ).resolves.toMatchObject({ statusCode: 200 });

    expect(isrProvider.activeNav).toHaveBeenCalledTimes(4);
    expect(isrProvider.activeAll).not.toHaveBeenCalled();
  });

  it('blocks mutations in demo mode without calling provider or ISR', async () => {
    (config as any).demo = true;
    const { navCategoryProvider, isrProvider } = createDeps();
    const controller = new NavCategoryController(navCategoryProvider as any, isrProvider as any);

    await expect(controller.createCategory({ name: 'Dev' })).resolves.toMatchObject({
      statusCode: 401,
    });
    await expect(controller.updateCategory('c1', { name: 'Dev' })).resolves.toMatchObject({
      statusCode: 401,
    });
    await expect(controller.deleteCategory('c1')).resolves.toMatchObject({ statusCode: 401 });
    await expect(
      controller.updateCategoriesSort({ categories: [{ id: 'c1', sort: 1 }] }),
    ).resolves.toMatchObject({ statusCode: 401 });

    expect(navCategoryProvider.createCategory).not.toHaveBeenCalled();
    expect(navCategoryProvider.updateCategory).not.toHaveBeenCalled();
    expect(navCategoryProvider.deleteCategory).not.toHaveBeenCalled();
    expect(navCategoryProvider.updateCategoriesSort).not.toHaveBeenCalled();
    expect(isrProvider.activeNav).not.toHaveBeenCalled();
  });

  it('returns 400 and skips activeNav when mutation provider calls fail', async () => {
    const { navCategoryProvider, isrProvider } = createDeps();
    navCategoryProvider.createCategory.mockRejectedValue(new Error('duplicate name'));
    navCategoryProvider.updateCategory.mockRejectedValue(new Error('invalid id'));
    navCategoryProvider.deleteCategory.mockRejectedValue(new Error('has tools'));
    navCategoryProvider.updateCategoriesSort.mockRejectedValue(new Error('bad sort'));
    const controller = new NavCategoryController(navCategoryProvider as any, isrProvider as any);

    await expect(controller.createCategory({ name: 'Dev' })).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'duplicate name',
    });
    await expect(controller.updateCategory('c1', { name: 'Dev' })).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'invalid id',
    });
    await expect(controller.deleteCategory('c1')).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'has tools',
    });
    await expect(
      controller.updateCategoriesSort({ categories: [{ id: 'c1', sort: 1 }] }),
    ).rejects.toMatchObject({
      status: HttpStatus.BAD_REQUEST,
      message: 'bad sort',
    });
    expect(isrProvider.activeNav).not.toHaveBeenCalled();
  });
});
