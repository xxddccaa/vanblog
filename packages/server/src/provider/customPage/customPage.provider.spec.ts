import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CustomPageProvider } from './customPage.provider';

describe('CustomPageProvider', () => {
  const createProvider = () => {
    const structuredDataService = {
      upsertCustomPage: jest.fn().mockResolvedValue(undefined),
      getCustomPageByPath: jest.fn().mockResolvedValue(null),
      listCustomPages: jest.fn().mockResolvedValue([]),
      deleteCustomPageByPath: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new CustomPageProvider(structuredDataService as any);
    return { provider, structuredDataService };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createCustomPage', () => {
    it('normalizes the route path and persists directly to structured data', async () => {
      const { provider, structuredDataService } = createProvider();

      const result = await provider.createCustomPage({
        name: 'Landing',
        path: ' /c/landing\\v2/?ref=nav#top ',
        type: 'file',
        html: '<h1>hi</h1>',
      } as any);

      expect(structuredDataService.getCustomPageByPath).toHaveBeenCalledWith('/landing/v2');
      expect(structuredDataService.upsertCustomPage).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: expect.any(String),
          name: 'Landing',
          path: '/landing/v2',
          type: 'file',
          html: '<h1>hi</h1>',
        }),
      );
      expect(result).toMatchObject({ name: 'Landing', path: '/landing/v2' });
    });

    it('throws ForbiddenException when a page with the normalized path already exists', async () => {
      const { provider, structuredDataService } = createProvider();
      structuredDataService.getCustomPageByPath.mockResolvedValue({ path: '/about', name: 'Existing' });

      await expect(
        provider.createCustomPage({ name: 'Dup', path: 'about', type: 'file' } as any),
      ).rejects.toThrow(ForbiddenException);

      expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
    });

    it.each(['', '   ', '../secret', '/valid/../escape', './dot'])(
      'rejects invalid path %p with BadRequestException before touching storage',
      async (badPath) => {
        const { provider, structuredDataService } = createProvider();

        await expect(
          provider.createCustomPage({ name: 'Bad', path: badPath, type: 'file' } as any),
        ).rejects.toThrow(BadRequestException);

        expect(structuredDataService.getCustomPageByPath).not.toHaveBeenCalled();
        expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
      },
    );
  });

  describe('updateCustomPage', () => {
    it('merges existing fields and upserts structured data', async () => {
      const { provider, structuredDataService } = createProvider();
      structuredDataService.getCustomPageByPath.mockResolvedValue({
        _id: 'page-id-1',
        name: 'Old Name',
        path: '/docs',
        type: 'file',
        html: '<p>old</p>',
      });

      const result = await provider.updateCustomPage({
        path: '/c/docs/',
        html: '<p>new</p>',
      } as any);

      expect(result).toEqual({ acknowledged: true, matchedCount: 1, modifiedCount: 1 });
      expect(structuredDataService.upsertCustomPage).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: 'page-id-1',
          name: 'Old Name',
          path: '/docs',
          html: '<p>new</p>',
          updatedAt: expect.any(Date),
        }),
      );
    });

    it('returns modifiedCount 0 without upserting when the page does not exist', async () => {
      const { provider, structuredDataService } = createProvider();
      structuredDataService.getCustomPageByPath.mockResolvedValue(null);

      const result = await provider.updateCustomPage({
        name: 'Ghost',
        path: 'ghost',
        type: 'file',
      } as any);

      expect(result).toEqual({ acknowledged: true, matchedCount: 0, modifiedCount: 0 });
      expect(structuredDataService.upsertCustomPage).not.toHaveBeenCalled();
    });

    it('throws BadRequestException on traversal path without querying storage', async () => {
      const { provider, structuredDataService } = createProvider();

      await expect(
        provider.updateCustomPage({ path: '/foo/../bar', name: 'Bad' } as any),
      ).rejects.toThrow(BadRequestException);

      expect(structuredDataService.getCustomPageByPath).not.toHaveBeenCalled();
    });
  });

  describe('getCustomPageByPath', () => {
    it('returns the page from structured data when found and null when absent', async () => {
      const { provider, structuredDataService } = createProvider();
      const page = { name: 'About', path: '/about', type: 'file', html: '<p>about</p>' };
      structuredDataService.getCustomPageByPath.mockResolvedValueOnce(page).mockResolvedValueOnce(null);

      await expect(provider.getCustomPageByPath('/c/about?x=1')).resolves.toEqual(page);
      await expect(provider.getCustomPageByPath('/missing')).resolves.toBeNull();
    });

    it('rejects empty or invalid paths with BadRequestException', async () => {
      const { provider, structuredDataService } = createProvider();

      await expect(provider.getCustomPageByPath('')).rejects.toThrow(BadRequestException);
      await expect(provider.getCustomPageByPath('../etc/passwd')).rejects.toThrow(
        BadRequestException,
      );
      expect(structuredDataService.getCustomPageByPath).not.toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('projects out html by default without mutating source objects', async () => {
      const { provider, structuredDataService } = createProvider();
      const plainPage = { name: 'A', path: '/a', type: 'file', html: '<p>secret</p>' };
      structuredDataService.listCustomPages.mockResolvedValue([plainPage, null]);

      const result = await provider.getAll();

      expect(structuredDataService.listCustomPages).toHaveBeenCalledWith(false);
      expect(result).toEqual([{ name: 'A', path: '/a', type: 'file' }, null]);
      expect(plainPage.html).toBe('<p>secret</p>');
    });

    it('keeps html when includeHtml is true', async () => {
      const { provider, structuredDataService } = createProvider();
      structuredDataService.listCustomPages.mockResolvedValue([
        { name: 'A', path: '/a', type: 'file', html: '<h1>A</h1>' },
      ]);

      const result = await provider.getAll(true);

      expect(structuredDataService.listCustomPages).toHaveBeenCalledWith(true);
      expect(result).toEqual([{ name: 'A', path: '/a', type: 'file', html: '<h1>A</h1>' }]);
    });
  });

  describe('deleteByPath', () => {
    it('normalizes the path and deletes from structured data', async () => {
      const { provider, structuredDataService } = createProvider();

      const result = await provider.deleteByPath(' /c/old-page/ ');

      expect(result).toEqual({ acknowledged: true, deletedCount: 1 });
      expect(structuredDataService.deleteCustomPageByPath).toHaveBeenCalledWith('/old-page');
    });

    it('throws BadRequestException for invalid paths before calling delete', async () => {
      const { provider, structuredDataService } = createProvider();

      await expect(provider.deleteByPath('../escape')).rejects.toThrow(BadRequestException);
      expect(structuredDataService.deleteCustomPageByPath).not.toHaveBeenCalled();
    });
  });
});
