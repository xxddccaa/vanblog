import { StaticProvider } from './static.provider';
import axios from 'axios';
import { HttpException } from '@nestjs/common';
import * as webpUtils from 'src/utils/webp';

jest.mock('axios');

const mockedAxios = axios as jest.MockedFunction<typeof axios>;
const PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kJ1cAAAAASUVORK5CYII=',
  'base64',
);
const SVG_BUFFER = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><script>alert(1)</script></svg>',
);

describe('StaticProvider', () => {
  beforeEach(() => {
    mockedAxios.mockReset();
  });

  it('updates imported static items with targeted PG upserts instead of refreshing the whole table', async () => {
    const staticModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const structuredDataService = {
      upsertStatic: jest.fn().mockResolvedValue(undefined),
      isInitialized: jest.fn().mockReturnValue(true),
      getStaticBySign: jest.fn().mockResolvedValue({
        _id: 'legacy-id',
        sign: 'abc',
        name: 'old.png',
        realPath: '/old.png',
        staticType: 'img',
        storageType: 'local',
      }),
    };
    const provider = new StaticProvider(
      staticModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.importItems([
      { sign: 'abc', name: 'new.png', realPath: '/new.png', staticType: 'img', storageType: 'local' } as any,
    ]);

    expect(staticModel.updateOne).toHaveBeenCalledWith(
      { _id: 'legacy-id' },
      expect.objectContaining({ sign: 'abc', name: 'new.png' }),
    );
    expect(structuredDataService.upsertStatic).toHaveBeenCalledWith(
      expect.objectContaining({ sign: 'abc', name: 'new.png', realPath: '/new.png' }),
    );
  });

  it('deletes using the PG static snapshot before removing the record from the model', async () => {
    const staticModel = {
      deleteOne: jest.fn().mockResolvedValue({ acknowledged: true, deletedCount: 1 }),
    };
    const localProvider = {
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getStaticBySign: jest.fn().mockResolvedValue({
        sign: 'abc',
        name: 'cover.png',
        realPath: '/img/cover.png',
        staticType: 'img',
        storageType: 'local',
      }),
      deleteStaticBySign: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new StaticProvider(
      staticModel as any,
      {} as any,
      {} as any,
      localProvider as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.deleteOneBySign('abc');

    expect(localProvider.deleteFile).toHaveBeenCalledWith('cover.png', 'img');
    expect(staticModel.deleteOne).toHaveBeenCalledWith({ sign: 'abc' });
    expect(structuredDataService.deleteStaticBySign).toHaveBeenCalledWith('abc');
  });

  it('rejects private image urls before scanning them from article content', async () => {
    const provider = new StaticProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(provider.fetchImg('http://127.0.0.1:3000/private.png')).resolves.toBeNull();
    expect(mockedAxios).not.toHaveBeenCalled();
  });

  it('rejects svg uploads before they can be stored in the local static directory', async () => {
    const provider = new StaticProvider(
      {} as any,
      { getStaticSetting: jest.fn().mockResolvedValue({ enableWebp: false }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const saveFileSpy = jest.spyOn(provider, 'saveFile').mockResolvedValue('/static/img/blocked.svg');

    await expect(
      provider.upload(
        {
          originalname: 'payload.svg',
          buffer: SVG_BUFFER,
        },
        'img',
      ),
    ).rejects.toBeInstanceOf(HttpException);

    expect(saveFileSpy).not.toHaveBeenCalled();
  });

  it('strips traversal segments from uploaded image names before generating the storage path', async () => {
    const provider = new StaticProvider(
      {} as any,
      { getStaticSetting: jest.fn().mockResolvedValue({ enableWebp: false }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(provider, 'getOneBySign').mockResolvedValue(null);
    const saveFileSpy = jest.spyOn(provider, 'saveFile').mockResolvedValue('/static/img/safe.png');

    await provider.upload(
      {
        originalname: '../../../tmp/evil.png',
        buffer: PNG_BUFFER,
      },
      'img',
    );

    expect(saveFileSpy).toHaveBeenCalledWith(
      'png',
      expect.stringMatching(/^[a-f0-9]{32}\.evil\.png$/),
      PNG_BUFFER,
      'img',
      expect.any(String),
      undefined,
    );
  });

  it('checks file existence asynchronously without fs.existsSync when listing static items', async () => {
    const actualFs = jest.requireActual('fs');
    const existsSyncMock = jest.fn(actualFs.existsSync);
    const accessMock = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('ENOENT'));

    await jest.isolateModulesAsync(async () => {
      jest.doMock('fs', () => ({
        ...actualFs,
        existsSync: existsSyncMock,
        promises: {
          ...actualFs.promises,
          access: accessMock,
        },
      }));
      const { StaticProvider: IsolatedStaticProvider } = require('./static.provider');
      // Clear import-time existsSync calls from loadConfig so only getByOption is asserted.
      existsSyncMock.mockClear();
      const structuredDataService = {
        isInitialized: jest.fn().mockReturnValue(true),
        queryStatics: jest.fn().mockResolvedValue({
          total: 2,
          items: [
            { sign: 'a', name: 'present.png', staticType: 'img', storageType: 'local' },
            { sign: 'b', name: 'missing.png', staticType: 'img', storageType: 'local' },
          ],
        }),
      };
      const provider = new IsolatedStaticProvider(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        structuredDataService as any,
      );

      const res = await provider.getByOption({ page: 1, pageSize: 10, view: 'admin' } as any);

      expect(existsSyncMock).not.toHaveBeenCalled();
      expect(accessMock).toHaveBeenCalledTimes(2);
      expect(res.data.map((item: any) => item.exists)).toEqual([true, false]);
    });
    jest.dontMock('fs');
  });

  it('rejects oversized pixel-bomb images with 413 before running compression or storage', async () => {
    const bombPng = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(bombPng);
    Buffer.from('IHDR').copy(bombPng, 12);
    bombPng.writeUInt32BE(8000, 16);
    bombPng.writeUInt32BE(6000, 20);
    const provider = new StaticProvider(
      {} as any,
      { getStaticSetting: jest.fn().mockResolvedValue({ enableWebp: true }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const saveFileSpy = jest.spyOn(provider, 'saveFile');

    await expect(
      provider.upload({ originalname: 'bomb.png', buffer: bombPng }, 'img'),
    ).rejects.toMatchObject({ status: 413 });
    expect(saveFileSpy).not.toHaveBeenCalled();
  });

  it('passes normalized outbound IPv6 image URLs directly to axios without encodeURI corrupting brackets', async () => {
    mockedAxios.mockResolvedValueOnce({ data: PNG_BUFFER } as any);
    const provider = new StaticProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const url = 'http://[2606:4700:4700::1111]/img.png';
    await expect(provider.fetchImg(url)).resolves.toEqual(PNG_BUFFER);
    expect(mockedAxios).toHaveBeenCalledWith(
      expect.objectContaining({
        url,
      }),
    );
  });

  it('rolls back the newly written local file when DB persistence fails', async () => {
    const localProvider = {
      saveFile: jest.fn().mockResolvedValue({
        realPath: '/static/img/new.png',
        meta: { type: 'png', width: 1, height: 1, size: '1 B' },
      }),
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new StaticProvider(
      {} as any,
      { getStaticSetting: jest.fn().mockResolvedValue({ storageType: 'local' }) } as any,
      {} as any,
      localProvider as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(provider, 'createInDB').mockRejectedValueOnce(new Error('db write failed'));

    await expect(
      provider.saveFile('png', 'new.png', PNG_BUFFER, 'img', 'sig123'),
    ).rejects.toThrow('db write failed');
    expect(localProvider.deleteFile).toHaveBeenCalledWith('new.png', 'img');
  });

  it('bounds concurrent image processing jobs to at most 3 in flight', async () => {
    let active = 0;
    let peak = 0;
    const resolvers: Array<() => void> = [];
    const compressSpy = jest.spyOn(webpUtils, 'compressImgToWebp').mockImplementation(
      (input: Buffer) =>
        new Promise<Buffer>((resolve) => {
          active += 1;
          peak = Math.max(peak, active);
          resolvers.push(() => {
            active -= 1;
            resolve(input);
          });
        }),
    );
    const provider = new StaticProvider(
      {} as any,
      { getStaticSetting: jest.fn().mockResolvedValue({ enableWebp: true }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(provider, 'getOneBySign').mockResolvedValue(null);
    jest.spyOn(provider, 'saveFile').mockResolvedValue('/static/img/ok.webp');

    const uploads = Array.from({ length: 6 }, (_, idx) =>
      provider.upload({ originalname: `img-${idx}.png`, buffer: PNG_BUFFER }, 'img'),
    );
    for (let i = 0; i < 10 && resolvers.length < 3; i += 1) {
      await Promise.resolve();
    }
    expect(peak).toBe(3);
    expect(resolvers.length).toBe(3);

    while (resolvers.length > 0 || active > 0) {
      const next = resolvers.shift();
      if (next) {
        next();
      }
      await Promise.resolve();
    }
    await Promise.all(uploads);
    expect(peak).toBe(3);
    compressSpy.mockRestore();
  });
});
