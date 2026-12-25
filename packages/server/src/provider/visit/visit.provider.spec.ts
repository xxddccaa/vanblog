import { VisitProvider } from './visit.provider';

describe('VisitProvider', () => {
  it('writes addBatch and rewriteToday directly to structured storage without touching visitModel', async () => {
    const saveMock = jest.fn();
    const visitModel = {
      updateOne: jest.fn(),
      create: jest.fn(),
    };
    const VisitCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = saveMock;
    }) as any;
    Object.assign(VisitCtor, visitModel);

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
      isInitialized: jest.fn().mockReturnValue(true),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(VisitCtor, structuredDataService as any);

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
    expect(VisitCtor).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(visitModel.updateOne).not.toHaveBeenCalled();
    expect(visitModel.create).not.toHaveBeenCalled();
  });

  it('imports visits with targeted PG upserts without dual-writing to vanblog_records', async () => {
    const saveMock = jest.fn();
    const visitModel = {
      updateOne: jest.fn(),
    };
    const VisitCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = saveMock;
    }) as any;
    Object.assign(VisitCtor, visitModel);

    const structuredDataService = {
      getVisitByDateAndPath: jest.fn().mockResolvedValue(null),
      isInitialized: jest.fn().mockReturnValue(true),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(VisitCtor, structuredDataService as any);

    await provider.import([{ date: '2024-01-01', pathname: '/post/1', viewer: 1, visited: 1 } as any]);

    expect(structuredDataService.upsertVisit).toHaveBeenCalledWith({
      date: '2024-01-01',
      pathname: '/post/1',
      viewer: 1,
      visited: 1,
    });
    expect(VisitCtor).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(visitModel.updateOne).not.toHaveBeenCalled();
  });

  it('updates imported visits using the PG snapshot without touching visitModel', async () => {
    const visitModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const VisitCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = jest.fn().mockResolvedValue(this);
    }) as any;
    Object.assign(VisitCtor, visitModel);

    const structuredDataService = {
      getVisitByDateAndPath: jest.fn().mockResolvedValue({
        date: '2024-01-01',
        pathname: '/post/1',
        viewer: 1,
        visited: 1,
      }),
      isInitialized: jest.fn().mockReturnValue(true),
      upsertVisit: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new VisitProvider(VisitCtor, structuredDataService as any);

    await provider.import([{ date: '2024-01-01', pathname: '/post/1', viewer: 6, visited: 5 } as any]);

    expect(visitModel.updateOne).not.toHaveBeenCalled();
    expect(VisitCtor).not.toHaveBeenCalled();
    expect(structuredDataService.upsertVisit).toHaveBeenCalledWith({
      date: '2024-01-01',
      pathname: '/post/1',
      viewer: 6,
      visited: 5,
    });
  });
});
