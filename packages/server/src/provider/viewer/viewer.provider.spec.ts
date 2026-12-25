import { ViewerProvider } from './viewer.provider';

describe('ViewerProvider', () => {
  it('writes create and createOrUpdate directly to structured storage without touching viewerModel', async () => {
    const saveMock = jest.fn();
    const viewerModel = {
      updateOne: jest.fn(),
    };
    const ViewerCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = saveMock;
    }) as any;
    Object.assign(ViewerCtor, viewerModel);

    const structuredDataService = {
      getViewerByDate: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ date: '2026-12-25', viewer: 10, visited: 4 }),
      isInitialized: jest.fn().mockReturnValue(true),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(ViewerCtor, structuredDataService as any);

    await provider.create({ date: '2026-12-24', viewer: 5, visited: 2 });
    await provider.createOrUpdate({ date: '2026-12-25', viewer: 10, visited: 4 });
    await provider.createOrUpdate({ date: '2026-12-25', viewer: 15, visited: 6 });

    expect(structuredDataService.upsertViewer).toHaveBeenCalledTimes(3);
    expect(structuredDataService.upsertViewer).toHaveBeenLastCalledWith(
      expect.objectContaining({ date: '2026-12-25', viewer: 15, visited: 6 }),
    );
    expect(ViewerCtor).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(viewerModel.updateOne).not.toHaveBeenCalled();
  });

  it('imports viewers with targeted PG upserts without dual-writing to vanblog_records', async () => {
    const saveMock = jest.fn();
    const viewerModel = {
      updateOne: jest.fn(),
    };
    const ViewerCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = saveMock;
    }) as any;
    Object.assign(ViewerCtor, viewerModel);

    const structuredDataService = {
      getViewerByDate: jest.fn().mockResolvedValue(null),
      isInitialized: jest.fn().mockReturnValue(true),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(ViewerCtor, structuredDataService as any);

    await provider.import([{ date: '2024-01-01', viewer: 1, visited: 2 } as any]);

    expect(structuredDataService.upsertViewer).toHaveBeenCalledWith({
      date: '2024-01-01',
      viewer: 1,
      visited: 2,
    });
    expect(ViewerCtor).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
    expect(viewerModel.updateOne).not.toHaveBeenCalled();
  });

  it('updates imported viewers using the PG snapshot without touching viewerModel', async () => {
    const viewerModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const ViewerCtor = jest.fn(function (this: any, payload: any) {
      Object.assign(this, payload);
      this.save = jest.fn().mockResolvedValue(this);
    }) as any;
    Object.assign(ViewerCtor, viewerModel);

    const structuredDataService = {
      getViewerByDate: jest.fn().mockResolvedValue({
        date: '2024-01-01',
        viewer: 3,
        visited: 4,
      }),
      isInitialized: jest.fn().mockReturnValue(true),
      upsertViewer: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ViewerProvider(ViewerCtor, structuredDataService as any);

    await provider.import([{ date: '2024-01-01', viewer: 8, visited: 9 } as any]);

    expect(viewerModel.updateOne).not.toHaveBeenCalled();
    expect(ViewerCtor).not.toHaveBeenCalled();
    expect(structuredDataService.upsertViewer).toHaveBeenCalledWith({
      date: '2024-01-01',
      viewer: 8,
      visited: 9,
    });
  });
});
