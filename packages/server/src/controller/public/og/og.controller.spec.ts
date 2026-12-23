import { DEFAULT_STYLE_CONFIG, getStylePresetById } from '@vanblog/style-engine';
import { Reflector } from '@nestjs/core';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { PublicOutputInterceptor } from 'src/provider/public-mask/public-output.interceptor';
import { compilePublicMask, normalizePublicMaskSetting } from 'src/utils/publicMask';
import { PublicOgController } from './og.controller';

function createMockRes() {
  const headers = new Map<string, string>();
  return {
    headers,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
  };
}

function createController(overrides: Partial<{
  articleProvider: any;
  categoryProvider: any;
  seriesProvider: any;
  metaProvider: any;
  privateSiteProvider: any;
  publicMaskProvider: any;
}> = {}) {
  const articleProvider = overrides.articleProvider ?? {
    getByIdOrPathname: jest.fn(),
  };
  const categoryProvider = overrides.categoryProvider ?? {
    getAllCategories: jest.fn().mockResolvedValue([
      { name: 'Engineering', private: false },
      { name: 'SecretCat', private: true },
    ]),
  };
  const seriesProvider = overrides.seriesProvider ?? {
    getPublicSeriesBySlug: jest.fn(),
  };
  const metaProvider = overrides.metaProvider ?? {
    getSiteInfo: jest.fn().mockResolvedValue({
      siteName: 'Acme Notes',
      siteDesc: 'Distributed systems journal',
      author: 'Alice',
    }),
  };
  const privateSiteProvider = overrides.privateSiteProvider ?? {
    isPrivateSite: jest.fn().mockResolvedValue(false),
  };
  const publicMaskProvider = overrides.publicMaskProvider ?? {
    getMasker: jest.fn().mockResolvedValue({
      version: 'mask-v1',
      active: false,
      mask: (text: string) => text,
      hasHit: () => false,
    }),
  };

  return {
    controller: new PublicOgController(
      articleProvider,
      categoryProvider,
      seriesProvider,
      metaProvider,
      privateSiteProvider,
      publicMaskProvider,
    ),
    mocks: {
      articleProvider,
      categoryProvider,
      seriesProvider,
      metaProvider,
      privateSiteProvider,
      publicMaskProvider,
    },
  };
}

describe('PublicOgController', () => {
  it('returns whitelisted post metadata without fenced code leakage and sets private, no-store', async () => {
    const { controller, mocks } = createController();
    mocks.articleProvider.getByIdOrPathname.mockResolvedValue({
      id: 42,
      pathname: 'og-guide',
      title: 'Offline OG Architecture',
      summary: '',
      content: [
        '# Overview',
        '',
        'Clean intro about sharp and font subsetting.',
        '',
        '```ts',
        'const secretToken = "do-not-expose";',
        '```',
      ].join('\n'),
      contentFormat: 'markdown',
      category: 'Engineering',
      categories: ['Engineering'],
      tags: ['og', 'sharp', 'nextjs', 'postgres', 'extra-tag'],
      author: 'Bob',
      updatedAt: '2026-12-15T01:00:00.000Z',
      hidden: false,
      private: false,
      deleted: false,
      password: '',
    });

    const res = createMockRes();
    const result = await controller.getPostOg('og-guide', res as any);

    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('cdn-cache-control')).toBe('no-store');
    expect(res.headers.get('cloudflare-cdn-cache-control')).toBe('no-store');
    expect(result.statusCode).toBe(200);
    expect(result.data).toMatchObject({
      discoverable: true,
      kind: 'post',
      id: 42,
      pathname: 'og-guide',
      title: 'Offline OG Architecture',
      category: 'Engineering',
      tags: ['og', 'sharp', 'nextjs', 'postgres'],
      author: 'Bob',
      siteName: 'Acme Notes',
    });
    expect((result.data as any).summary).toContain('Clean intro about sharp');
    expect((result.data as any).summary).not.toContain('secretToken');
    expect((result.data as any).versionTag).toMatch(/^[a-f0-9]{12}$/);
  });

  it('returns empty summary for HTML works lacking manual summary and never leaks raw HTML/JS', async () => {
    const { controller, mocks } = createController();
    mocks.articleProvider.getByIdOrPathname.mockResolvedValue({
      id: 77,
      pathname: 'shader-toy',
      title: 'Raymarching Demo',
      summary: '',
      content: '<html><body><script>const INTERNAL_SECRET = 12345;</script></body></html>',
      contentFormat: 'html',
      category: 'Engineering',
      categories: ['Engineering'],
      tags: ['webgl'],
      updatedAt: '2026-12-15T01:00:00.000Z',
      hidden: false,
      private: false,
      deleted: false,
    });

    const result = await controller.getPostOg('77');
    expect(result.data).toMatchObject({
      discoverable: true,
      kind: 'work',
      id: 77,
      summary: '',
    });
  });

  it('returns identical fallback payloads across hidden, private, password, deleted, private-category, and missing posts', async () => {
    const { controller, mocks } = createController();
    const cases = [
      null,
      { id: 1, title: 'Hidden', hidden: true, category: 'Engineering', updatedAt: '2026-01-01' },
      { id: 2, title: 'Private', private: true, category: 'Engineering', updatedAt: '2026-01-01' },
      {
        id: 3,
        title: 'Password',
        password: 'pw',
        category: 'Engineering',
        updatedAt: '2026-01-01',
      },
      { id: 4, title: 'Deleted', deleted: true, category: 'Engineering', updatedAt: '2026-01-01' },
      {
        id: 5,
        title: 'InSecretCategory',
        category: 'SecretCat',
        categories: ['SecretCat'],
        updatedAt: '2026-01-01',
      },
    ];

    const outputs = [];
    for (const candidate of cases) {
      mocks.articleProvider.getByIdOrPathname.mockResolvedValueOnce(candidate);
      outputs.push(await controller.getPostOg('case'));
    }

    for (const out of outputs) {
      expect(out).toEqual({
        statusCode: 200,
        data: {
          discoverable: false,
          kind: 'fallback',
          siteName: 'Acme Notes',
          siteDesc: 'Distributed systems journal',
          styleConfig: DEFAULT_STYLE_CONFIG,
        },
      });
    }
  });

  it('fails closed when privateSite is true or checks throw', async () => {
    const { controller, mocks } = createController();
    mocks.articleProvider.getByIdOrPathname.mockResolvedValue({
      id: 10,
      title: 'Public Post',
      category: 'Engineering',
    });

    mocks.privateSiteProvider.isPrivateSite.mockResolvedValueOnce(true);
    const privateRes = await controller.getPostOg('10');
    expect(privateRes.data.discoverable).toBe(false);
    expect(mocks.articleProvider.getByIdOrPathname).not.toHaveBeenCalled();

    mocks.privateSiteProvider.isPrivateSite.mockRejectedValueOnce(new Error('db down'));
    const errPrivacyRes = await controller.getPostOg('10');
    expect(errPrivacyRes.data.discoverable).toBe(false);

    mocks.categoryProvider.getAllCategories.mockRejectedValueOnce(new Error('pg down'));
    const errCatRes = await controller.getPostOg('10');
    expect(errCatRes.data.discoverable).toBe(false);

    mocks.publicMaskProvider.getMasker.mockRejectedValueOnce(new Error('mask corrupt'));
    const errMaskRes = await controller.getPostOg('10');
    expect(errMaskRes.data.discoverable).toBe(false);
  });

  it('resolves series OG metadata and falls back when series is absent or empty', async () => {
    const { controller, mocks } = createController();
    mocks.seriesProvider.getPublicSeriesBySlug.mockResolvedValueOnce({
      id: 3,
      slug: 'rust-notes',
      title: 'Rust Systems Series',
      description: 'Memory models and zero-cost abstractions.',
      publishedCount: 5,
      updatedAt: '2026-12-15T02:00:00.000Z',
    });

    const found = await controller.getSeriesOg('rust-notes');
    expect(found.data).toMatchObject({
      discoverable: true,
      kind: 'series',
      slug: 'rust-notes',
      title: 'Rust Systems Series',
      publishedCount: 5,
    });

    mocks.seriesProvider.getPublicSeriesBySlug.mockResolvedValueOnce({
      slug: 'empty-series',
      title: 'Empty',
      publishedCount: 0,
    });
    const emptyRes = await controller.getSeriesOg('empty-series');
    expect(emptyRes.data).toEqual({
      discoverable: false,
      kind: 'fallback',
      siteName: 'Acme Notes',
      siteDesc: 'Distributed systems journal',
      styleConfig: DEFAULT_STYLE_CONFIG,
    });
  });

  it('masks OG text fields through PublicOutputInterceptor and changes versionTag on mask update', async () => {
    const settingV1 = normalizePublicMaskSetting({
      enabled: true,
      replacements: { custom: '[REDACTED]', secret: '[SECRET]', email: '[EMAIL]', ip: '[IP]' },
      rules: [{ id: 'r1', enabled: true, type: 'keyword', pattern: 'TopSecretTerm' }],
    });
    const maskerV1 = compilePublicMask(settingV1);

    const { controller } = createController({
      publicMaskProvider: {
        getMasker: jest.fn().mockResolvedValue(maskerV1),
      },
      articleProvider: {
        getByIdOrPathname: jest.fn().mockResolvedValue({
          id: 91,
          pathname: 'masked-og-post',
          title: 'Using TopSecretTerm Safely',
          summary: 'Details with TopSecretTerm included',
          contentFormat: 'markdown',
          category: 'Engineering',
          categories: ['Engineering'],
          tags: ['TopSecretTerm'],
          updatedAt: '2026-12-15T03:00:00.000Z',
          hidden: false,
          private: false,
          deleted: false,
        }),
      },
    });

    const interceptor = new PublicOutputInterceptor(new Reflector(), {
      getMasker: jest.fn().mockResolvedValue(maskerV1),
    } as any);

    const mockReq = { params: { id: '91' }, query: {} };
    const mockRes = createMockRes();
    const context = {
      getType: () => 'http',
      getClass: () => PublicOgController,
      getHandler: () => controller.getPostOg,
      switchToHttp: () => ({
        getRequest: () => mockReq,
        getResponse: () => mockRes,
      }),
    } as unknown as ExecutionContext;
    const directPayload = await controller.getPostOg('91', mockRes as any);
    const maskedViaObs = await lastValueFrom(
      await interceptor.intercept(context, { handle: () => of(directPayload) }),
    );

    expect((maskedViaObs as any).data.title).toBe('Using [REDACTED] Safely');
    expect((maskedViaObs as any).data.summary).toBe('Details with [REDACTED] included');
    expect((maskedViaObs as any).data.tags).toEqual(['[REDACTED]']);

    const maskerV2 = compilePublicMask(
      normalizePublicMaskSetting({
        ...settingV1,
        rules: [
          ...settingV1.rules,
          { id: 'r2', enabled: true, type: 'keyword', pattern: 'AnotherTerm' },
        ],
      }),
    );
    const { controller: controllerV2 } = createController({
      publicMaskProvider: {
        getMasker: jest.fn().mockResolvedValue(maskerV2),
      },
      articleProvider: {
        getByIdOrPathname: jest.fn().mockResolvedValue({
          id: 91,
          pathname: 'masked-og-post',
          title: 'Using TopSecretTerm Safely',
          summary: 'Details with TopSecretTerm included',
          contentFormat: 'markdown',
          category: 'Engineering',
          categories: ['Engineering'],
          tags: ['TopSecretTerm'],
          updatedAt: '2026-12-15T03:00:00.000Z',
          hidden: false,
          private: false,
          deleted: false,
        }),
      },
    });
    const payloadV2 = await controllerV2.getPostOg('91');
    expect((payloadV2.data as any).versionTag).not.toBe((directPayload.data as any).versionTag);
  });

  it('switches immediately from discoverable metadata to fallback when category becomes private', async () => {
    const categoriesState = [{ name: 'Research', private: false }];
    const { controller, mocks } = createController({
      categoryProvider: {
        getAllCategories: jest.fn(async () => categoriesState),
      },
      articleProvider: {
        getByIdOrPathname: jest.fn().mockResolvedValue({
          id: 55,
          pathname: 'category-privacy-post',
          title: 'Private Switch Test',
          summary: 'Summary visible only while category is public',
          contentFormat: 'markdown',
          category: 'Research',
          categories: ['Research'],
          tags: ['notes'],
          updatedAt: '2026-12-15T04:00:00.000Z',
          hidden: false,
          private: false,
          deleted: false,
        }),
      },
    });

    const before = await controller.getPostOg('category-privacy-post');
    expect(before.data.discoverable).toBe(true);
    expect((before.data as any).title).toBe('Private Switch Test');

    categoriesState[0].private = true;
    const after = await controller.getPostOg('category-privacy-post');
    expect(after.data).toEqual({
      discoverable: false,
      kind: 'fallback',
      siteName: 'Acme Notes',
      siteDesc: 'Distributed systems journal',
      styleConfig: DEFAULT_STYLE_CONFIG,
    });
    expect(mocks.categoryProvider.getAllCategories).toHaveBeenCalledTimes(2);
  });

  it('includes normalized styleConfig and rotates versionTag when site theme changes', async () => {
    const editorialPreset = getStylePresetById('editorial-print')!.config;
    const tokyoPreset = getStylePresetById('tokyo-night')!.config;
    let activeStyleConfig = editorialPreset;
    const article = {
      id: 88,
      pathname: 'theme-sync-post',
      title: 'Theme Sync OG',
      summary: 'Checks styleConfig propagation',
      contentFormat: 'markdown',
      category: 'Design',
      categories: ['Design'],
      tags: ['theme'],
      updatedAt: '2026-12-15T05:00:00.000Z',
      hidden: false,
      private: false,
      deleted: false,
    };

    const { controller } = createController({
      metaProvider: {
        getSiteInfo: jest.fn(async () => ({
          siteName: 'Acme Notes',
          siteDesc: 'Journal',
          author: 'Alice',
          styleConfig: activeStyleConfig,
        })),
      },
      articleProvider: {
        getByIdOrPathname: jest.fn().mockResolvedValue(article),
      },
    });

    const first = await controller.getPostOg('theme-sync-post');
    expect(first.data.discoverable).toBe(true);
    expect(first.data.styleConfig.presetId).toBe('editorial-print');

    activeStyleConfig = tokyoPreset;
    const second = await controller.getPostOg('theme-sync-post');
    expect(second.data.discoverable).toBe(true);
    expect(second.data.styleConfig.presetId).toBe('tokyo-night');
    expect((second.data as any).versionTag).not.toBe((first.data as any).versionTag);
  });
});
