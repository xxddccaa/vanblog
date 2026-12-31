import { VisitProvider } from './visit.provider';

describe('VisitProvider', () => {
  it('writes addBatch and rewriteToday directly to structured storage', async () => {
    const structuredDataService = {
      getVisitByDateAndPath: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          date: '2026-12-25',
          pathname: '/post/1',
          viewer: 10,
          visited: 4,
        })
        .mockResolvedValueOnce({
          date: '2026-12-25',
          pathname: '/post/1',
          viewer: 12,
          visited: 5,
        }),
      getLastVisitByPath: jest.fn().mockResolvedValue({
        date: '2026-12-24',
        pathname: '/post/1',
        viewer: 8,
        visited: 3,
      }),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(structuredDataService as any);

    await provider.addBatch({
      pathname: '/post/1',
      viewerDelta: 2,
      visitedDelta: 1,
      date: '2026-12-25',
    });
    await provider.addBatch({
      pathname: '/post/1',
      viewerDelta: 2,
      visitedDelta: 1,
      date: '2026-12-25',
    });
    await provider.rewriteToday('/post/1', 20, 9);

    expect(structuredDataService.upsertVisit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        date: '2026-12-25',
        pathname: '/post/1',
        viewer: 10,
        visited: 4,
      }),
    );
    expect(structuredDataService.upsertVisit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        date: '2026-12-25',
        pathname: '/post/1',
        viewer: 12,
        visited: 5,
      }),
    );
    expect(structuredDataService.upsertVisit).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        pathname: '/post/1',
        viewer: 20,
        visited: 9,
      }),
    );
  });

  it('imports visits with targeted PG upserts', async () => {
    const structuredDataService = {
      getVisitByDateAndPath: jest.fn().mockResolvedValue(null),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(structuredDataService as any);

    await provider.import([{ date: '2024-01-01', pathname: '/post/1', viewer: 1, visited: 1 } as any]);

    expect(structuredDataService.upsertVisit).toHaveBeenCalledWith({
      date: '2024-01-01',
      pathname: '/post/1',
      viewer: 1,
      visited: 1,
    });
  });

  it('updates imported visits using the PG snapshot', async () => {
    const structuredDataService = {
      getVisitByDateAndPath: jest.fn().mockResolvedValue({
        date: '2024-01-01',
        pathname: '/post/1',
        viewer: 1,
        visited: 1,
      }),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(structuredDataService as any);

    await provider.import([{ date: '2024-01-01', pathname: '/post/1', viewer: 6, visited: 5 } as any]);

    expect(structuredDataService.upsertVisit).toHaveBeenCalledWith({
      date: '2024-01-01',
      pathname: '/post/1',
      viewer: 6,
      visited: 5,
    });
  });
});
