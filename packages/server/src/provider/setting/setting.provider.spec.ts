import { BadRequestException } from '@nestjs/common';
import { BUILTIN_MENU_VERSION, SettingProvider } from './setting.provider';
import { defaultMenu } from 'src/types/menu.dto';
import { defaultAdminThemeSetting } from 'src/types/setting.dto';
import { decode } from 'js-base64';

describe('SettingProvider adminTheme', () => {
  const createProvider = () => {
    const settingModel = {
      create: jest.fn().mockResolvedValue({ _id: 'setting-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
      find: jest.fn(),
    };
    const structuredDataService = {
      getSetting: jest.fn().mockResolvedValue(null),
      upsertSetting: jest.fn().mockResolvedValue(undefined),
      listSettings: jest.fn().mockResolvedValue([]),
    };

    const provider = new SettingProvider(
      settingModel as any,
      null as any,
      structuredDataService as any,
    );

    return {
      provider,
      settingModel,
      structuredDataService,
    };
  };

  it('creates the default admin theme when the setting is missing', async () => {
    const { provider, settingModel, structuredDataService } = createProvider();

    await expect(provider.getAdminThemeSetting()).resolves.toEqual(defaultAdminThemeSetting);
    expect(settingModel.create).toHaveBeenCalledWith({
      type: 'adminTheme',
      value: defaultAdminThemeSetting,
    });
    expect(structuredDataService.upsertSetting).toHaveBeenCalledWith(
      'adminTheme',
      defaultAdminThemeSetting,
      'setting-1',
    );
  });

  it('normalizes legacy 4-color payloads while preserving custom hex values', async () => {
    const { provider, structuredDataService } = createProvider();
    structuredDataService.getSetting.mockResolvedValue({
      value: {
        lightPrimaryColor: 'bad-color',
        darkPrimaryColor: '#ABCDEF',
        lightBackgroundColor: '#F5F7FA',
        darkBackgroundColor: 'bad-dark',
      },
    });

    await expect(provider.getAdminThemeSetting()).resolves.toEqual({
      ...defaultAdminThemeSetting,
      presetId: 'custom',
      customTokens: {
        light: { canvas: '#f5f7fa' },
        dark: { accent: '#abcdef' },
      },
      lightPrimaryColor: defaultAdminThemeSetting.lightPrimaryColor,
      darkPrimaryColor: '#abcdef',
      lightBackgroundColor: '#f5f7fa',
      darkBackgroundColor: defaultAdminThemeSetting.darkBackgroundColor,
    });
  });

  it('upgrades built-in legacy 4-color defaults to the macOS Studio default preset', async () => {
    const { provider, structuredDataService } = createProvider();
    structuredDataService.getSetting.mockResolvedValue({
      value: {
        lightPrimaryColor: '#1772b4',
        darkPrimaryColor: '#60a5fa',
        lightBackgroundColor: '#f4f8fb',
        darkBackgroundColor: '#111827',
      },
    });

    await expect(provider.getAdminThemeSetting()).resolves.toEqual(defaultAdminThemeSetting);
  });

  it('normalizes and persists legacy 4-color updates alongside full v1 style configs', async () => {
    const { provider, settingModel, structuredDataService } = createProvider();
    structuredDataService.getSetting
      .mockResolvedValueOnce({ value: defaultAdminThemeSetting })
      .mockResolvedValueOnce({ value: defaultAdminThemeSetting });

    const expectedLegacyMigrated = {
      ...defaultAdminThemeSetting,
      presetId: 'custom',
      customTokens: {
        light: { canvas: '#fafbfc' },
        dark: { accent: '#abc123', canvas: '#101820' },
      },
      lightPrimaryColor: defaultAdminThemeSetting.lightPrimaryColor,
      darkPrimaryColor: '#abc123',
      lightBackgroundColor: '#fafbfc',
      darkBackgroundColor: '#101820',
    };

    await expect(
      provider.updateAdminThemeSetting({
        lightPrimaryColor: '#INVALID',
        darkPrimaryColor: '#ABC123',
        lightBackgroundColor: '#FAFBFC',
        darkBackgroundColor: '#101820',
      } as any),
    ).resolves.toEqual(expectedLegacyMigrated);

    expect(settingModel.updateOne).toHaveBeenCalledWith(
      { type: 'adminTheme' },
      {
        type: 'adminTheme',
        value: expectedLegacyMigrated,
        updatedAt: expect.any(Date),
      },
      { upsert: true },
    );
    expect(structuredDataService.upsertSetting).toHaveBeenCalledWith(
      'adminTheme',
      expectedLegacyMigrated,
    );

    const v1Payload = {
      ...defaultAdminThemeSetting,
      presetId: 'linear-graphite' as const,
      lightPaletteId: 'linear-graphite-light',
      darkPaletteId: 'linear-graphite-dark',
      chrome: {
        radius: 'sharp' as const,
        elevation: 'bordered' as const,
        density: 'compact' as const,
        typography: 'mono-accent' as const,
        shellLayout: 'classic' as const,
      },
      editor: {
        previewMode: 'writing-paper' as const,
        codeTheme: 'nord-frost' as const,
        maxWidthCh: 70,
      },
    };

    const savedV1 = await provider.updateAdminThemeSetting(v1Payload);
    expect(savedV1.presetId).toBe('linear-graphite');
    expect(savedV1.chrome.density).toBe('compact');
    expect(savedV1.editor.previewMode).toBe('writing-paper');
    expect(savedV1.lightPrimaryColor).toBe('#4f46e5');
  });

  describe('encodeLayoutSetting animations', () => {
    it('generates and appends css and script for all enabled animation types', () => {
      const { provider } = createProvider();

      const encoded = provider.encodeLayoutSetting({
        css: '.custom { color: red; }',
        script: 'console.log("custom");',
        animations: {
          enabled: true,
          snowflake: { enabled: true, count: 20 },
          particles: { enabled: true, count: 30 },
          heartClick: { enabled: true },
          mouseDrag: { enabled: true },
        },
      } as any);

      const css = decode(encoded.css);
      const script = decode(encoded.script);

      expect(css).toContain('.custom { color: red; }');
      expect(css).toContain('.snow-container');
      expect(css).toContain('.particles-canvas');
      expect(css).toContain('.heart-particle');
      expect(css).toContain('.mouse-drag-canvas');

      expect(script).toContain('console.log("custom");');
      expect(script).toContain('class SnowflakeSystem');
      expect(script).toContain('class CanvasNest');
      expect(script).toContain('heart-particle');
      expect(script).toContain('class MouseDragSystem');
    });

    it('creates css and script fields when animations are enabled without existing css/script', () => {
      const { provider } = createProvider();

      const encoded = provider.encodeLayoutSetting({
        animations: {
          snowflake: { enabled: true },
        },
      } as any);

      expect(decode(encoded.css)).toContain('.snow-container');
      expect(decode(encoded.script)).toContain('class SnowflakeSystem');
    });

    it('omits animation code when all animations are disabled', () => {
      const { provider } = createProvider();

      const encoded = provider.encodeLayoutSetting({
        css: '.only-custom {}',
        script: 'window.__x = 1;',
        animations: {
          enabled: false,
          snowflake: { enabled: false },
          particles: { enabled: false },
          heartClick: { enabled: false },
          mouseDrag: { enabled: false },
        },
      } as any);

      expect(decode(encoded.css)).toBe('.only-custom {}');
      expect(decode(encoded.script)).toBe('window.__x = 1;');
    });
  });

  describe('search setting', () => {
    it('masks apiKey for admin reads while preserving stored secrets across partial updates', async () => {
      const { provider, structuredDataService } = createProvider();
      structuredDataService.getSetting.mockResolvedValue({
        value: {
          semanticEnabled: true,
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'secret-token',
          model: 'BAAI/bge-m3',
          dimensions: 1024,
        },
      });

      const adminView = await provider.getAdminSearchSetting();
      expect(adminView).toEqual({
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        apiKeySet: true,
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      });

      const updated = await provider.updateSearchSetting({
        model: 'text-embedding-3-small',
        apiKey: '',
      });
      expect(updated.apiKey).toBe('');
      expect(updated.apiKeySet).toBe(true);
      expect(updated.model).toBe('text-embedding-3-small');
      expect(structuredDataService.upsertSetting).toHaveBeenCalledWith(
        'search',
        expect.objectContaining({
          apiKey: 'secret-token',
          model: 'text-embedding-3-small',
        }),
      );
    });
  });

  describe('washDefaultMenu upgrade', () => {
    it('upgrades legacy 8-item menus with / first, /series second, and /works included, then respects manual edits', async () => {
      const { provider, structuredDataService } = createProvider();
      let storedMenu: any = {
        value: {
          data: [
            { id: 0, name: '首页', value: '/', level: 0 },
            { id: 1, name: '标签', value: '/tag', level: 0 },
            { id: 2, name: '分类', value: '/category', level: 0 },
            { id: 3, name: '时间线', value: '/timeline', level: 0 },
            { id: 4, name: '友链', value: '/link', level: 0 },
            { id: 5, name: '个人动态', value: '/moment', level: 0 },
            { id: 6, name: '导航', value: '/nav', level: 0 },
            { id: 7, name: '关于', value: '/about', level: 0 },
          ],
        },
      };
      structuredDataService.getSetting.mockImplementation(async (type: string) =>
        type === 'menu' ? storedMenu : null,
      );
      structuredDataService.upsertSetting.mockImplementation(async (_type: string, value: any) => {
        storedMenu = { value };
      });

      await provider.washDefaultMenu();

      expect(storedMenu.value.builtinMenuVersion).toBe(3);
      expect(storedMenu.value.builtinMenuVersion).toBe(BUILTIN_MENU_VERSION);
      expect(storedMenu.value.data[0].value).toBe('/');
      expect(storedMenu.value.data[1].value).toBe('/series');
      expect(storedMenu.value.data[2].value).toBe('/works');
      expect(storedMenu.value.data.find((m: any) => m.value === '/moment')?.name).toBe('动态');
      expect(storedMenu.value.data).toHaveLength(defaultMenu.length);

      // Simulate admin explicitly removing /nav after upgrade; restart must not re-add it.
      await provider.updateMenuSetting({
        data: storedMenu.value.data.filter((item: any) => item.value !== '/nav'),
      });
      expect(storedMenu.value.builtinMenuVersion).toBe(BUILTIN_MENU_VERSION);
      expect(storedMenu.value.data.some((item: any) => item.value === '/nav')).toBe(false);

      structuredDataService.upsertSetting.mockClear();
      await provider.washDefaultMenu();
      expect(structuredDataService.upsertSetting).not.toHaveBeenCalled();
    });

    it('upgrades existing v2 menu order from [/series, /, /works] to [/, /series, /works]', async () => {
      const { provider, structuredDataService } = createProvider();
      let storedMenu: any = {
        value: {
          builtinMenuVersion: 2,
          data: [
            { id: 8, name: '专栏', value: '/series', level: 0 },
            { id: 0, name: '首页', value: '/', level: 0 },
            { id: 9, name: '作品', value: '/works', level: 0 },
            { id: 1, name: '标签', value: '/tag', level: 0 },
            { id: 2, name: '分类', value: '/category', level: 0 },
            { id: 3, name: '时间线', value: '/timeline', level: 0 },
            { id: 4, name: '友链', value: '/link', level: 0 },
            { id: 5, name: '动态', value: '/moment', level: 0 },
            { id: 7, name: '关于', value: '/about', level: 0 },
          ],
        },
      };
      structuredDataService.getSetting.mockImplementation(async (type: string) =>
        type === 'menu' ? storedMenu : null,
      );
      structuredDataService.upsertSetting.mockImplementation(async (_type: string, value: any) => {
        storedMenu = { value };
      });

      await provider.washDefaultMenu();

      expect(storedMenu.value.builtinMenuVersion).toBe(3);
      expect(storedMenu.value.data.map((m: any) => m.value)).toEqual([
        '/',
        '/series',
        '/works',
        '/tag',
        '/category',
        '/timeline',
        '/link',
        '/moment',
        '/about',
      ]);
    });
  });

  describe('font setting validation', () => {
    it('rejects malicious CSS/XSS payloads, disallowed protocols, and invalid whitelist values', async () => {
      const { provider, structuredDataService, settingModel } = createProvider();
      structuredDataService.getSetting.mockResolvedValue({
        value: { mode: 'off', scope: 'body', fontFamily: '', faces: [] },
      });

      const invalidPayloads: any[] = [
        { mode: 'evil' },
        { scope: 'iframe' },
        { cnFont: 'not-a-preset' },
        { enFont: 'toString' },
        { mode: 'custom', fontFamily: '"Bad";}</style><script>alert(1)</script>' },
        { mode: 'custom', fontFamily: 'expression(alert(1))' },
        { mode: 'custom', fontFamily: '@import "https://evil.example/x.css"' },
        {
          mode: 'custom',
          faces: [{ family: 'Bad</style><script>alert(1)</script>', src: '/static/font/a.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: 'javascript:alert(1)' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: 'data:font/woff2;base64,AAAA' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: 'http://cdn.example.com/font.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '//cdn.example.com/font.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/../secret.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a\tWenKai.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a\nWenKai.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a\u00a0WenKai.woff2' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: 'https://cdn.example.com/My Font.woff2' }],
        },
        {
          mode: 'custom',
          fontFamily: '"UnclosedFont',
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a.woff2', format: 'svg' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a.woff2', weight: '400;}</style>' }],
        },
        {
          mode: 'custom',
          faces: [{ family: 'GoodFont', src: '/static/font/a.woff2', style: 'italic;color:red' }],
        },
      ];

      for (const payload of invalidPayloads) {
        await expect(provider.updateFontSetting(payload)).rejects.toThrow(BadRequestException);
      }
      expect(settingModel.updateOne).not.toHaveBeenCalled();
    });

    it('accepts valid custom fonts and drops unsafe faces when reading legacy records', async () => {
      const { provider, structuredDataService, settingModel } = createProvider();
      structuredDataService.getSetting.mockResolvedValue({
        value: {
          mode: 'custom',
          scope: 'site',
          fontFamily: '"Bad";}</style><script>alert(1)</script>',
          faces: [
            { family: 'SafeFont', src: '/static/font/safe.woff2', format: 'woff2', weight: '400', style: 'normal' },
            { family: 'EvilFont', src: 'javascript:alert(1)' },
          ],
        },
      });

      await expect(provider.getFontSetting()).resolves.toEqual({
        mode: 'custom',
        scope: 'site',
        cnFont: 'system',
        enFont: 'system',
        fontFamily: '',
        faces: [
          {
            family: 'SafeFont',
            src: '/static/font/safe.woff2',
            format: 'woff2',
            weight: '400',
            style: 'normal',
          },
        ],
      });

      await provider.updateFontSetting({
        mode: 'custom',
        scope: 'body',
        fontFamily: '"MyFont", "PingFang SC", sans-serif',
        faces: [
          {
            family: 'MyFont',
            src: 'https://cdn.example.com/fonts/MyFont.woff2',
            weight: '100 900',
            style: 'normal',
            format: 'woff2',
          },
          {
            family: 'LXGW WenKai',
            src: '/static/font/abc123.LXGW WenKai.woff2',
            weight: '400',
            style: 'normal',
            format: 'woff2',
          },
        ],
      });

      expect(settingModel.updateOne).toHaveBeenCalledWith(
        { type: 'font' },
        expect.objectContaining({
          value: expect.objectContaining({
            mode: 'custom',
            scope: 'body',
            fontFamily: '"MyFont", "PingFang SC", sans-serif',
            faces: [
              {
                family: 'MyFont',
                src: 'https://cdn.example.com/fonts/MyFont.woff2',
                weight: '100 900',
                style: 'normal',
                format: 'woff2',
              },
              {
                family: 'LXGW WenKai',
                src: '/static/font/abc123.LXGW WenKai.woff2',
                weight: '400',
                style: 'normal',
                format: 'woff2',
              },
            ],
          }),
        }),
        { upsert: true },
      );
    });
  });
});
