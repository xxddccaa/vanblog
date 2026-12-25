import { NotFoundException } from '@nestjs/common';
import { PublicSeriesController } from './series.controller';

describe('PublicSeriesController', () => {
  const createController = () => {
    const seriesProvider = {
      getPublicSeriesList: jest.fn(),
      getPublicSeriesBySlug: jest.fn(),
      getPublicSeriesItems: jest.fn(),
      getPublicArticleSeriesNav: jest.fn(),
    };
    const controller = new PublicSeriesController(seriesProvider as any);
    return { controller, seriesProvider };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('listSeries', () => {
    it('returns items and computed total wrapped in the standard envelope', async () => {
      const { controller, seriesProvider } = createController();
      const items = [
        { id: 1, slug: 'rust-notes', title: 'Rust Notes' },
        { id: 2, slug: 'k8s-ops', title: 'Kubernetes Ops' },
      ];
      seriesProvider.getPublicSeriesList.mockResolvedValue(items);

      await expect(controller.listSeries()).resolves.toEqual({
        statusCode: 200,
        data: {
          items,
          total: 2,
        },
      });
    });

    it('returns empty items with total 0 when no public series exist', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicSeriesList.mockResolvedValue([]);

      await expect(controller.listSeries()).resolves.toEqual({
        statusCode: 200,
        data: {
          items: [],
          total: 0,
        },
      });
    });

    it('propagates provider errors', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicSeriesList.mockRejectedValue(new Error('db read error'));

      await expect(controller.listSeries()).rejects.toThrow('db read error');
    });
  });

  describe('getSeriesBySlug', () => {
    it('returns the series summary when found', async () => {
      const { controller, seriesProvider } = createController();
      const series = { id: 3, slug: 'distributed-systems', title: 'Distributed Systems' };
      seriesProvider.getPublicSeriesBySlug.mockResolvedValue(series);

      await expect(controller.getSeriesBySlug('distributed-systems')).resolves.toEqual({
        statusCode: 200,
        data: { series },
      });
      expect(seriesProvider.getPublicSeriesBySlug).toHaveBeenCalledWith('distributed-systems');
    });

    it('throws NotFoundException when the series does not exist or is hidden', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicSeriesBySlug.mockResolvedValue(null);

      await expect(controller.getSeriesBySlug('missing-series')).rejects.toThrow(
        new NotFoundException('Series "missing-series" not found'),
      );
    });
  });

  describe('listSeriesItems', () => {
    it('uses default page=1 and pageSize=50 when query parameters are omitted', async () => {
      const { controller, seriesProvider } = createController();
      const providerResult = {
        series: { id: 1, slug: 'ts-guide', title: 'TS Guide' },
        items: [{ id: 10, title: 'Intro' }],
        total: 1,
      };
      seriesProvider.getPublicSeriesItems.mockResolvedValue(providerResult);

      const response = await controller.listSeriesItems('ts-guide');

      expect(seriesProvider.getPublicSeriesItems).toHaveBeenCalledWith('ts-guide', {
        page: 1,
        pageSize: 50,
      });
      expect(response).toEqual({
        statusCode: 200,
        data: {
          ...providerResult,
          page: 1,
          pageSize: 50,
        },
      });
    });

    it.each([
      ['2', '20', 2, 20],
      ['0', '0', 1, 50],
      ['-5', '-10', 1, 1],
      ['abc', 'invalid', 1, 50],
      ['', '', 1, 50],
      ['3', '1', 3, 1],
      ['4', '100', 4, 100],
      ['5', '500', 5, 100],
    ])(
      'normalizes query pagination (page=%p, pageSize=%p) to { page: %d, pageSize: %d }',
      async (rawPage, rawPageSize, expectedPage, expectedPageSize) => {
        const { controller, seriesProvider } = createController();
        seriesProvider.getPublicSeriesItems.mockResolvedValue({
          series: { id: 1, slug: 'guide' },
          items: [],
          total: 0,
        });

        const response = await controller.listSeriesItems('guide', rawPage, rawPageSize);

        expect(seriesProvider.getPublicSeriesItems).toHaveBeenCalledWith('guide', {
          page: expectedPage,
          pageSize: expectedPageSize,
        });
        expect(response.data.page).toBe(expectedPage);
        expect(response.data.pageSize).toBe(expectedPageSize);
      },
    );

    it('throws NotFoundException when the target series is not found', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicSeriesItems.mockResolvedValue(null);

      await expect(controller.listSeriesItems('ghost', '2', '10')).rejects.toThrow(
        new NotFoundException('Series "ghost" not found'),
      );
      expect(seriesProvider.getPublicSeriesItems).toHaveBeenCalledWith('ghost', {
        page: 2,
        pageSize: 10,
      });
    });

    it('propagates unexpected provider errors', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicSeriesItems.mockRejectedValue(new Error('query timeout'));

      await expect(controller.listSeriesItems('guide', '1', '10')).rejects.toThrow('query timeout');
    });
  });

  describe('getArticleSeries', () => {
    it('returns navigation entries for an article id or pathname', async () => {
      const { controller, seriesProvider } = createController();
      const navEntries = [
        {
          id: 1,
          slug: 'rust-notes',
          title: 'Rust Notes',
          index: 2,
          total: 3,
          previous: { id: 10, title: 'Chapter 1' },
          next: { id: 12, title: 'Chapter 3' },
        },
      ];
      seriesProvider.getPublicArticleSeriesNav.mockResolvedValue(navEntries);

      await expect(controller.getArticleSeries('11')).resolves.toEqual({
        statusCode: 200,
        data: { series: navEntries },
      });
      expect(seriesProvider.getPublicArticleSeriesNav).toHaveBeenCalledWith('11');
    });

    it('returns an empty list when the article does not belong to any public series', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicArticleSeriesNav.mockResolvedValue([]);

      await expect(controller.getArticleSeries('standalone-post')).resolves.toEqual({
        statusCode: 200,
        data: { series: [] },
      });
      expect(seriesProvider.getPublicArticleSeriesNav).toHaveBeenCalledWith('standalone-post');
    });

    it('propagates provider errors', async () => {
      const { controller, seriesProvider } = createController();
      seriesProvider.getPublicArticleSeriesNav.mockRejectedValue(new Error('nav lookup failed'));

      await expect(controller.getArticleSeries('11')).rejects.toThrow('nav lookup failed');
    });
  });
});
