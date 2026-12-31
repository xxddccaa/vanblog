import fs from 'fs';
import { InitProvider } from './init.provider';

describe('InitProvider', () => {
  const createProvider = (options: { existingAdmin?: any; existingMeta?: any } = {}) => {
    const settingProvider = {
      updateMenuSetting: jest.fn().mockResolvedValue(undefined),
      getStaticSetting: jest.fn().mockResolvedValue(null),
      updateStaticSetting: jest.fn().mockResolvedValue(undefined),
      getVersionSetting: jest.fn().mockResolvedValue(null),
      updateVersionSetting: jest.fn().mockResolvedValue(undefined),
    };
    const cacheProvider = {
      set: jest.fn().mockResolvedValue(undefined),
    };
    const websiteProvider = {
      restart: jest.fn().mockResolvedValue(undefined),
    };
    const structuredDataService = {
      upsertUser: jest.fn().mockResolvedValue(undefined),
      upsertMeta: jest.fn().mockResolvedValue(undefined),
      getUserById: jest.fn().mockResolvedValue(options.existingAdmin ?? null),
      getMeta: jest.fn().mockResolvedValue(options.existingMeta ?? null),
      listCategories: jest.fn().mockResolvedValue([]),
      upsertCategory: jest.fn().mockResolvedValue(undefined),
      listCustomPages: jest.fn().mockResolvedValue([]),
      upsertCustomPage: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new InitProvider(
      settingProvider as any,
      cacheProvider as any,
      websiteProvider as any,
      structuredDataService as any,
    );

    return {
      provider,
      settingProvider,
      cacheProvider,
      websiteProvider,
      structuredDataService,
    };
  };

  it('initializes a fresh site and persists the admin user and meta to structured storage', async () => {
    const {
      provider,
      settingProvider,
      websiteProvider,
      structuredDataService,
    } = createProvider();

    const result = await provider.init({
      user: {
        username: 'dong',
        password: 'encrypted-password',
        nickname: 'Dong',
      },
      siteInfo: {
        siteName: 'Dong Blog',
        author: 'Dong',
      },
    } as any);

    expect(result).toBe('初始化成功!');
    expect(settingProvider.updateMenuSetting).toHaveBeenCalled();
    expect(structuredDataService.upsertUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, name: 'dong', nickname: 'Dong', type: 'admin' }),
    );
    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          siteName: 'Dong Blog',
          author: 'Dong',
          since: expect.any(Date),
        }),
      }),
    );
    expect(websiteProvider.restart).toHaveBeenCalledWith('初始化');
  });

  it('updates the existing admin instead of creating a duplicate user', async () => {
    const existingAdmin = {
      id: 0,
      name: 'legacy-admin',
      password: 'legacy-password',
      salt: 'legacy-salt',
      nickname: 'Legacy',
      type: 'admin',
    };
    const { provider, structuredDataService } = createProvider({
      existingAdmin,
      existingMeta: {
        siteInfo: { siteName: 'Legacy Blog' },
        links: [],
        socials: [],
        menus: [],
        rewards: [],
        about: { updatedAt: new Date(), content: '' },
        categories: [],
        viewer: 0,
        visited: 0,
        totalWordCount: 0,
      },
    });

    await provider.init({
      user: {
        username: 'current-admin',
        password: 'encrypted-password',
        nickname: 'Current',
      },
      siteInfo: {
        siteName: 'Restored Site',
      },
    } as any);

    expect(structuredDataService.upsertUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, name: 'current-admin', nickname: 'Current', type: 'admin' }),
    );
  });

  it('reports initialization state based on whether admin user id 0 exists', async () => {
    const fresh = createProvider();
    expect(await fresh.provider.checkHasInited()).toBe(false);
    expect(fresh.structuredDataService.getUserById).toHaveBeenCalledWith(0);

    const initialized = createProvider({
      existingAdmin: {
        id: 0,
        name: 'admin',
      },
    });
    expect(await initialized.provider.checkHasInited()).toBe(true);
    expect(initialized.structuredDataService.getUserById).toHaveBeenCalledWith(0);
  });

  it('fills safe defaults when optional site info is omitted during initialization', async () => {
    const { provider, structuredDataService } = createProvider();

    await provider.init({
      user: {
        username: 'debug',
        password: 'encrypted-password',
        nickname: 'Debug Nick',
      },
      siteInfo: {},
    } as any);

    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          author: 'Debug Nick',
          authorDesc: '',
          authorLogo: '',
          favicon: '',
          siteName: 'VanBlog',
          siteDesc: '',
          baseUrl: '',
          since: expect.any(Date),
        }),
      }),
    );
  });

  it('merges existing meta fields during re-initialization', async () => {
    const existingMeta = {
      siteInfo: { siteName: 'Legacy Blog', author: 'Legacy' },
      links: [],
      socials: [],
      menus: [],
      rewards: [],
      about: { updatedAt: new Date('2026-04-01T00:00:00.000Z'), content: '' },
      categories: [],
      viewer: 2,
      visited: 1,
      totalWordCount: 12,
    };
    const { provider, structuredDataService } = createProvider({
      existingMeta,
    });

    await provider.init({
      user: {
        username: 'meta-admin',
        password: 'encrypted-password',
        nickname: 'Meta Admin',
      },
      siteInfo: {
        siteName: 'Current Blog',
      },
    } as any);

    expect(structuredDataService.upsertMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        siteInfo: expect.objectContaining({
          siteName: 'Current Blog',
          author: 'Meta Admin',
        }),
        viewer: 2,
        visited: 1,
      }),
    );
  });

  it('does not print the raw restore key into application logs', async () => {
    const { provider, cacheProvider } = createProvider();
    const warnSpy = jest.spyOn(provider.logger, 'warn').mockImplementation(() => undefined);
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined as any);

    await provider.initRestoreKey();

    expect(cacheProvider.set).toHaveBeenCalledWith('restoreKey', expect.any(String));
    const issuedKey = cacheProvider.set.mock.calls[0]?.[1];
    expect(writeSpy).toHaveBeenCalledWith('/var/log/restore.key', issuedKey, { encoding: 'utf-8' });
    const logMessages = warnSpy.mock.calls.map((call) => String(call[0] || ''));
    expect(
      logMessages.some((message) => message.includes(String(issuedKey || ''))),
    ).toBe(false);
  });
});
