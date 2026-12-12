import { CategoryController } from './category.controller';

describe('CategoryController', () => {
  it('does not expose detailed category records to anonymous requests on the public admin route', async () => {
    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue(['Tech', 'Life']),
    };
    const controller = new CategoryController(categoryProvider as any, {} as any);

    const result = await controller.getAllCategory({ user: undefined } as any, 'true');

    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(false);
    expect(result).toEqual({
      statusCode: 200,
      data: ['Tech', 'Life'],
    });
  });

  it('still allows detailed category records for the admin user', async () => {
    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue([
        { name: 'Private', private: true, password: 'secret' },
      ]),
    };
    const controller = new CategoryController(categoryProvider as any, {} as any);

    const result = await controller.getAllCategory({ user: { id: 0 } } as any, 'true');

    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(true);
    expect(result).toEqual({
      statusCode: 200,
      data: [{ name: 'Private', private: true, password: 'secret' }],
    });
  });

  it('excludes credentialed category details for scoped API tokens with sub=0', async () => {
    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue(['Private']),
    };
    const controller = new CategoryController(categoryProvider as any, {} as any);

    const result = await controller.getAllCategory(
      { user: { id: 0, tokenType: 'api', scopes: ['content:read'] } } as any,
      'true',
    );

    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(false);
    expect(result).toEqual({
      statusCode: 200,
      data: ['Private'],
    });
  });

  it('strips article password hashes from GET /api/admin/category/:name for API tokens and collaborators', async () => {
    const categoryProvider = {
      getArticlesByCategory: jest.fn().mockResolvedValue([
        { id: 9, title: 'Secret in Category', private: true, password: 'hashed-password' },
      ]),
    };
    const controller = new CategoryController(categoryProvider as any, {} as any);

    const apiRes = await controller.getCategoryByName('Engineering', {
      user: { id: 0, tokenType: 'api', scopes: ['content:read'] },
    } as any);
    expect(apiRes.data).toEqual([{ id: 9, title: 'Secret in Category', private: true }]);

    const collaboratorRes = await controller.getCategoryByName('Engineering', {
      user: { id: 2, permissions: ['article:update'] },
    } as any);
    expect(collaboratorRes.data).toEqual([{ id: 9, title: 'Secret in Category', private: true }]);

    const adminRes = await controller.getCategoryByName('Engineering', {
      user: { id: 0, type: 'admin' },
    } as any);
    expect(adminRes.data).toEqual([
      { id: 9, title: 'Secret in Category', private: true, password: 'hashed-password' },
    ]);
  });
});
