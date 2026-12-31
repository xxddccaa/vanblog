import { BadRequestException } from '@nestjs/common';
import { DEFAULT_STYLE_CONFIG } from '@vanblog/style-engine';
import { MetaProvider } from './meta.provider';

describe('MetaProvider', () => {
  it('stamps siteInfo.updatedAt when site info changes and upserts structured meta', async () => {
    const existingMeta = {
      siteInfo: {
        siteName: 'VanBlog',
        baseUrl: 'https://old.example.com',
      },
    };
    const structuredDataService = {
      getMeta: jest.fn().mockResolvedValue(existingMeta),
      upsertMeta: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new MetaProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.updateSiteInfo({
      siteName: 'Edge Cache Blog',
      baseUrl: 'https://example.com',
    });

    expect(structuredDataService.upsertMeta).toHaveBeenCalledTimes(1);
    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          siteName: 'Edge Cache Blog',
          baseUrl: 'https://example.com',
          updatedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('swallows total word refresh failures so the server does not crash on malformed articles', async () => {
    jest.useFakeTimers();

    const logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const provider = new MetaProvider(
      {} as any,
      {} as any,
      {} as any,
      {
        countTotalWords: jest.fn().mockRejectedValue(new Error('bad article content')),
      } as any,
      {} as any,
      {
        getMeta: jest.fn().mockResolvedValue({}),
        upsertMeta: jest.fn(),
      } as any,
    );
    (provider as any).logger = logger;

    await provider.updateTotalWords('测试');
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
    await Promise.resolve();

    expect(logger.error).toHaveBeenCalledWith(
      '测试触发更新字数缓存失败',
      expect.stringContaining('bad article content'),
    );

    jest.useRealTimers();
  });

  it('validates and persists styleConfig while syncing defaultTheme', async () => {
    const existingMeta = {
      siteInfo: {
        siteName: 'VanBlog',
        defaultTheme: 'light',
      },
    };
    const structuredDataService = {
      getMeta: jest.fn().mockResolvedValue(existingMeta),
      upsertMeta: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new MetaProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.updateSiteInfo({
      styleConfig: {
        ...DEFAULT_STYLE_CONFIG,
        presetId: 'geek-terminal',
        defaultMode: 'dark',
        lightPaletteId: 'warm-ink',
        darkPaletteId: 'obsidian-emerald',
      },
    });

    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          defaultTheme: 'dark',
          styleConfig: expect.objectContaining({
            presetId: 'geek-terminal',
            defaultMode: 'dark',
            lightPaletteId: 'warm-ink',
            darkPaletteId: 'obsidian-emerald',
          }),
        }),
      }),
    );
  });

  it('rejects invalid styleConfig payloads before writing to storage', async () => {
    const structuredDataService = {
      getMeta: jest.fn().mockResolvedValue({ siteInfo: { siteName: 'VanBlog' } }),
      upsertMeta: jest.fn(),
    };
    const provider = new MetaProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await expect(
      provider.updateSiteInfo({
        styleConfig: {
          ...DEFAULT_STYLE_CONFIG,
          customTokens: {
            light: {
              bg: '#fff; body { display: none; }',
            },
          },
        } as any,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      provider.updateSiteInfo({
        styleConfig: {
          ...DEFAULT_STYLE_CONFIG,
          lightPaletteId: 'obsidian-emerald',
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(structuredDataService.upsertMeta).not.toHaveBeenCalled();
  });

  it('keeps stored styleConfig.defaultMode synchronized when updating defaultTheme alone', async () => {
    const existingMeta = {
      siteInfo: {
        siteName: 'VanBlog',
        defaultTheme: 'light',
        styleConfig: {
          ...DEFAULT_STYLE_CONFIG,
          defaultMode: 'light',
        },
      },
    };
    const structuredDataService = {
      getMeta: jest.fn().mockResolvedValue(existingMeta),
      upsertMeta: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new MetaProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.updateSiteInfo({
      defaultTheme: 'dark',
    });

    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          defaultTheme: 'dark',
          styleConfig: expect.objectContaining({
            defaultMode: 'dark',
          }),
        }),
      }),
    );
  });
});
