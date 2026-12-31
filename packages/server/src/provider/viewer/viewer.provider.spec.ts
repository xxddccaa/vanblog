import { ViewerProvider } from './viewer.provider';

describe('ViewerProvider', () => {
  it('writes create and createOrUpdate directly to structured storage', async () => {
    const structuredDataService = {
      getViewerByDate: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ date: '2026-12-25', viewer: 10, visited: 4 }),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(structuredDataService as any);

    await provider.create({ date: '2026-12-24', viewer: 5, visited: 2 });
    await provider.createOrUpdate({ date: '2026-12-25', viewer: 10, visited: 4 });
    await provider.createOrUpdate({ date: '2026-12-25', viewer: 15, visited: 6 });

    expect(structuredDataService.upsertViewer).toHaveBeenCalledTimes(3);
    expect(structuredDataService.upsertViewer).toHaveBeenLastCalledWith(
      expect.objectContaining({ date: '2026-12-25', viewer: 15, visited: 6 }),
    );
  });

  it('imports viewers with targeted PG upserts', async () => {
    const structuredDataService = {
      getViewerByDate: jest.fn().mockResolvedValue(null),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(structuredDataService as any);

    await provider.import([{ date: '2024-01-01', viewer: 1, visited: 2 } as any]);

    expect(structuredDataService.upsertViewer).toHaveBeenCalledWith({
      date: '2024-01-01',
      viewer: 1,
      visited: 2,
    });
  });

  it('updates imported viewers using the PG snapshot', async () => {
    const structuredDataService = {
      getViewerByDate: jest.fn().mockResolvedValue({
        date: '2024-01-01',
        viewer: 3,
        visited: 4,
      }),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(structuredDataService as any);

    await provider.import([{ date: '2024-01-01', viewer: 8, visited: 9 } as any]);

    expect(structuredDataService.upsertViewer).toHaveBeenCalledWith({
      date: '2024-01-01',
      viewer: 8,
      visited: 9,
    });
  });
});
