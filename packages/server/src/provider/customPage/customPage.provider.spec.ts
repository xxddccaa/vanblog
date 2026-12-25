import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CustomPageProvider } from './customPage.provider';

describe('CustomPageProvider', () => {
  const createProvider = (initialized = true) => {
    const customPageModel = {
      findOne: jest.fn(),
      create: jest.fn(),
      updateOne: jest.fn(),
      find: jest.fn(),
      deleteOne: jest.fn(),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(initialized),
      upsertCustomPage: jest.fn().mockResolvedValue(undefined),
      getCustomPageByPath: jest.fn().mockResolvedValue(null),
      listCustomPages: jest.fn().mockResolvedValue([]),
      deleteCustomPageByPath: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new CustomPageProvider(customPageModel as any, structuredDataService as any);
    return { provider, customPageModel, structuredDataService };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createCustomPage', () => {
    it('normalizes the route path, persists the page, and syncs to structured data using toObject()', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();
      customPageModel.findOne.mockResolvedValue(null);
      const plainDoc = {
        _id: 'pg-1',
        name: 'Landing',
        path: '/landing/v2',
        type: 'file',
        html: '<h1>hi</h1>',
      };
      const createdDoc = {
        ...plainDoc,
        toObject: jest.fn().mockReturnValue(plainDoc),
      };
      customPageModel.create.mockResolvedValue(createdDoc);

      const result = await provider.createCustomPage({
        name: 'Landing',
        path: ' /c/landing\\v2/?ref=nav#top ',
        type: 'file',
        html: '<h1>hi</h1>',
      } as any);

      expect(customPageModel.findOne).toHaveBeenCalledWith({ path: '/landing/v2' });
      expect(customPageModel.create).toHaveBeenCalledWith({
        name: 'Landing',
        path: '/landing/v2',
        type: 'file',
        html: '<h1>hi</h1>',
      });
      expect(createdDoc.toObject).toHaveBeenCalledTimes(1);
      expect(structuredDataService.upsertCustomPage).toHaveBeenCalledWith(plainDoc);
      expect(result).toBe(createdDoc);
    });

    it('upserts the created record directly when toObject is not defined', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();
      customPageModel.findOne.mockResolvedValue(null);
      const created = { name: 'Root', path: '/', type: 'folder' };
      customPageModel.create.mockResolvedValue(created);

      await provider.createCustomPage({ name: 'Root', path: '/c', type: 'folder' } as any);

      expect(customPageModel.findOne).toHaveBeenCalledWith({ path: '/' });
      expect(structuredDataService.upsertCustomPage).toHaveBeenCalledWith(created);
    });

    it('throws ForbiddenException when a page with the normalized path already exists', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();
      customPageModel.findOne.mockResolvedValue({ path: '/about', name: 'Existing' });

      await expect(
        provider.createCustomPage({ name: 'Dup', path: 'about', type: 'file' } as any),
      ).rejects.toThrow(ForbiddenException);

      expect(customPageModel.findOne).toHaveBeenCalledWith({ path: '/about' });
      expect(customPageModel.create).not.toHaveBeenCalled();
      expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
    });

    it.each(['', '   ', '../secret', '/valid/../escape', './dot'])(
      'rejects invalid path %p with BadRequestException before touching storage',
      async (badPath) => {
        const { provider, customPageModel, structuredDataService } = createProvider();

        await expect(
          provider.createCustomPage({ name: 'Bad', path: badPath, type: 'file' } as any),
        ).rejects.toThrow(BadRequestException);

        expect(customPageModel.findOne).not.toHaveBeenCalled();
        expect(customPageModel.create).not.toHaveBeenCalled();
        expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
      },
    );
  });

  describe('updateCustomPage', () => {
    it('merges existing _doc fields, updates storage, and upserts structured data', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(true);
      structuredDataService.getCustomPageByPath.mockResolvedValue({
        _id: 'page-id-1',
        _doc: {
          _id: 'page-id-1',
          name: 'Old Name',
          path: '/docs',
          type: 'file',
          html: '<p>old</p>',
        },
      });
      customPageModel.updateOne.mockResolvedValue({ modifiedCount: 1 });

      const result = await provider.updateCustomPage({
        path: '/c/docs/',
        html: '<p>new</p>',
      } as any);

      expect(result).toEqual({ modifiedCount: 1 });
      expect(customPageModel.updateOne).toHaveBeenCalledWith(
        { path: '/docs' },
        expect.objectContaining({
          _id: 'page-id-1',
          name: 'Old Name',
          path: '/docs',
          type: 'file',
          html: '<p>new</p>',
          updatedAt: expect.any(Date),
        }),
      );
      expect(structuredDataService.upsertCustomPage).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: 'page-id-1',
          name: 'Old Name',
          path: '/docs',
          html: '<p>new</p>',
        }),
      );
    });

    it('updates model without upserting structured data when the page does not currently exist', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(true);
      structuredDataService.getCustomPageByPath.mockResolvedValue(null);
      customPageModel.updateOne.mockResolvedValue({ modifiedCount: 0 });

      const result = await provider.updateCustomPage({
        name: 'Ghost',
        path: 'ghost',
        type: 'file',
      } as any);

      expect(result).toEqual({ modifiedCount: 0 });
      expect(customPageModel.updateOne).toHaveBeenCalledWith(
        { path: '/ghost' },
        expect.objectContaining({
          name: 'Ghost',
          path: '/ghost',
          type: 'file',
          _id: undefined,
          updatedAt: expect.any(Date),
        }),
      );
      expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
    });

    it('throws BadRequestException on traversal path without querying storage', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();

      await expect(
        provider.updateCustomPage({ path: '/foo/../bar', name: 'Bad' } as any),
      ).rejects.toThrow(BadRequestException);

      expect(structuredDataService.getCustomPageByPath).not.toHaveBeenCalled();
      expect(customPageModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('getCustomPageByPath', () => {
    it('returns the page from structured data when found', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(false);
      const page = { name: 'About', path: '/about', type: 'file', html: '<p>about</p>' };
      structuredDataService.getCustomPageByPath.mockResolvedValue(page);

      await expect(provider.getCustomPageByPath('/c/about?x=1')).resolves.toEqual(page);
      expect(structuredDataService.getCustomPageByPath).toHaveBeenCalledWith('/about');
      expect(customPageModel.findOne).not.toHaveBeenCalled();
    });

    it('returns null without model fallback when structured data is initialized and has no match', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(true);
      structuredDataService.getCustomPageByPath.mockResolvedValue(null);

      await expect(provider.getCustomPageByPath('/missing')).resolves.toBeNull();
      expect(customPageModel.findOne).not.toHaveBeenCalled();
    });

    it('falls back to customPageModel.findOne when structured data is not initialized', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(false);
      structuredDataService.getCustomPageByPath.mockResolvedValue(null);
      const legacyPage = { name: 'Legacy', path: '/legacy', type: 'file' };
      customPageModel.findOne.mockResolvedValue(legacyPage);

      await expect(provider.getCustomPageByPath('legacy')).resolves.toEqual(legacyPage);
      expect(customPageModel.findOne).toHaveBeenCalledWith({ path: '/legacy' });
    });

    it('rejects empty or invalid paths with BadRequestException', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();

      await expect(provider.getCustomPageByPath('')).rejects.toThrow(BadRequestException);
      await expect(provider.getCustomPageByPath('../etc/passwd')).rejects.toThrow(
        BadRequestException,
      );
      expect(structuredDataService.getCustomPageByPath).not.toHaveBeenCalled();
      expect(customPageModel.findOne).not.toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('projects out html by default without mutating source objects from structured data', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(true);
      const plainPage = { name: 'A', path: '/a', type: 'file', html: '<p>secret</p>' };
      const wrappedPage = {
        _doc: { name: 'B', path: '/b', type: 'file', html: '<p>more</p>' },
      };
      structuredDataService.listCustomPages.mockResolvedValue([plainPage, wrappedPage, null]);

      const result = await provider.getAll();

      expect(structuredDataService.listCustomPages).toHaveBeenCalledWith(false);
      expect(customPageModel.find).not.toHaveBeenCalled();
      expect(result).toEqual([
        { name: 'A', path: '/a', type: 'file' },
        { name: 'B', path: '/b', type: 'file' },
        null,
      ]);
      expect(plainPage.html).toBe('<p>secret</p>');
      expect(wrappedPage._doc.html).toBe('<p>more</p>');
    });

    it('keeps html when includeHtml is true', async () => {
      const { provider, structuredDataService } = createProvider(true);
      structuredDataService.listCustomPages.mockResolvedValue([
        { _doc: { name: 'A', path: '/a', type: 'file', html: '<h1>A</h1>' } },
      ]);

      const result = await provider.getAll(true);

      expect(structuredDataService.listCustomPages).toHaveBeenCalledWith(true);
      expect(result).toEqual([{ name: 'A', path: '/a', type: 'file', html: '<h1>A</h1>' }]);
    });

    it('returns an empty list without model fallback when structured data is initialized', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(true);
      structuredDataService.listCustomPages.mockResolvedValue([]);

      await expect(provider.getAll()).resolves.toEqual([]);
      expect(customPageModel.find).not.toHaveBeenCalled();
    });

    it('falls back to customPageModel.find with proper projection when uninitialized', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider(false);
      structuredDataService.listCustomPages.mockResolvedValue([]);
      customPageModel.find
        .mockResolvedValueOnce([{ name: 'A', path: '/a' }])
        .mockResolvedValueOnce([{ name: 'A', path: '/a', html: '<p>A</p>' }]);

      await expect(provider.getAll(false)).resolves.toEqual([{ name: 'A', path: '/a' }]);
      expect(customPageModel.find).toHaveBeenNthCalledWith(1, {}, { html: 0 });

      await expect(provider.getAll(true)).resolves.toEqual([
        { name: 'A', path: '/a', html: '<p>A</p>' },
      ]);
      expect(customPageModel.find).toHaveBeenNthCalledWith(2, {}, undefined);
    });
  });

  describe('deleteByPath', () => {
    it('normalizes the path and deletes from both model and structured data', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();
      customPageModel.deleteOne.mockResolvedValue({ deletedCount: 1 });

      const result = await provider.deleteByPath(' /c/old-page/ ');

      expect(result).toEqual({ deletedCount: 1 });
      expect(customPageModel.deleteOne).toHaveBeenCalledWith({ path: '/old-page' });
      expect(structuredDataService.deleteCustomPageByPath).toHaveBeenCalledWith('/old-page');
    });

    it('throws BadRequestException for invalid paths before calling delete', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();

      await expect(provider.deleteByPath('../escape')).rejects.toThrow(BadRequestException);
      expect(customPageModel.deleteOne).not.toHaveBeenCalled();
      expect(structuredDataService.deleteCustomPageByPath).not.toHaveBeenCalled();
    });

    it('does not delete from structured data if model deletion fails', async () => {
      const { provider, customPageModel, structuredDataService } = createProvider();
      customPageModel.deleteOne.mockRejectedValue(new Error('delete failed'));

      await expect(provider.deleteByPath('/broken')).rejects.toThrow('delete failed');
      expect(structuredDataService.deleteCustomPageByPath).not.toHaveBeenCalled();
    });
  });
});
