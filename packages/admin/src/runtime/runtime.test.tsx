import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = {
  fetchAllMeta: vi.fn(),
  getAdminLayoutConfig: vi.fn(),
  getAdminThemeConfig: vi.fn(),
};

const historyMock = {
  location: { pathname: '/' },
  push: vi.fn(),
};

const sessionMocks = {
  handleAdminAuthExpired: vi.fn(),
  hasStoredAdminToken: vi.fn(() => true),
  isAuthExpiredResponse: vi.fn(
    (response: any) => response?.statusCode === 401 && response?.message === 'Unauthorized',
  ),
};

const themeMocks = {
  readStoredAdminThemeConfig: vi.fn(() => ({ preset: 'fallback' })),
  storeAdminThemeConfig: vi.fn((cfg: any) => ({ ...cfg, stored: true })),
};

vi.mock('@/services/van-blog/api', () => ({
  fetchAllMeta: (...args: any[]) => apiMocks.fetchAllMeta(...args),
  getAdminLayoutConfig: (...args: any[]) => apiMocks.getAdminLayoutConfig(...args),
  getAdminThemeConfig: (...args: any[]) => apiMocks.getAdminThemeConfig(...args),
}));
vi.mock('@umijs/max', () => ({
  history: {
    get location() {
      return historyMock.location;
    },
    push: (...args: any[]) => historyMock.push(...args),
  },
}));
vi.mock('@/utils/adminSession', () => ({
  ADMIN_INIT_PATH: '/init',
  ADMIN_LOGIN_PATH: '/user/login',
  ADMIN_RESTORE_PATH: '/user/restore',
  handleAdminAuthExpired: (...args: any[]) => sessionMocks.handleAdminAuthExpired(...args),
  hasStoredAdminToken: () => sessionMocks.hasStoredAdminToken(),
  isAuthExpiredResponse: (response: any) => sessionMocks.isAuthExpiredResponse(response),
}));
vi.mock('@/utils/adminTheme', () => ({
  readStoredAdminThemeConfig: () => themeMocks.readStoredAdminThemeConfig(),
  storeAdminThemeConfig: (cfg: any) => themeMocks.storeAdminThemeConfig(cfg),
}));

let initialStateHelpers: typeof import('./initialState');
let menuDataHelpers: typeof import('./menuData');
let requestConfigHelpers: typeof import('./requestConfig');

beforeAll(async () => {
  initialStateHelpers = await import('./initialState');
  menuDataHelpers = await import('./menuData');
  requestConfigHelpers = await import('./requestConfig');
});

describe('admin runtime requestConfig', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('adapts 200, 233, 401, 403, and generic error responses', () => {
    const { adaptAdminErrorResponse, adminRequestConfig, injectAdminTokenInterceptor } =
      requestConfigHelpers;

    expect(adaptAdminErrorResponse({ statusCode: 200, message: 'ok', data: 1 })).toEqual({
      statusCode: 200,
      message: 'ok',
      data: 1,
      success: true,
      errorMessage: 'ok',
    });
    expect(adaptAdminErrorResponse({ statusCode: 233, message: 'init' }).success).toBe(true);
    expect(adaptAdminErrorResponse({ statusCode: 401, message: 'Unauthorized' })).toMatchObject({
      success: false,
      errorMessage: '登录失效',
    });
    expect(
      adaptAdminErrorResponse({ statusCode: 403, message: 'Forbidden resource' }),
    ).toMatchObject({
      success: false,
      errorMessage: '权限不足！',
    });
    expect(adminRequestConfig.errorConfig.adaptor).toBe(adaptAdminErrorResponse);
    expect(adminRequestConfig.requestInterceptors).toEqual([injectAdminTokenInterceptor]);
  });

  it('injects the stored token or literal null and enables interceptors', () => {
    const { injectAdminTokenInterceptor } = requestConfigHelpers;

    expect(injectAdminTokenInterceptor('/api/admin/meta', { method: 'GET' })).toEqual({
      url: '/api/admin/meta',
      options: {
        method: 'GET',
        interceptors: true,
        headers: { token: 'null' },
      },
    });

    window.localStorage.setItem('token', 'abc-123');
    expect(
      injectAdminTokenInterceptor('/api/admin/meta', {
        headers: { 'X-Custom': 'yes', token: 'stale' },
      }),
    ).toEqual({
      url: '/api/admin/meta',
      options: {
        interceptors: true,
        headers: { 'X-Custom': 'yes', token: 'abc-123' },
      },
    });
  });
});

describe('admin runtime menuData', () => {
  it('returns original menu list when adminLayoutConfig is absent', () => {
    const { buildConfiguredAdminMenus } = menuDataHelpers;
    const menus = [{ path: '/article', name: 'Articles', icon: 'orig' }];
    expect(buildConfiguredAdminMenus(menus, null)).toBe(menus);
    expect(buildConfiguredAdminMenus(menus, {})).toBe(menus);
  });

  it('filters hidden entries, sorts by order, renames items, and falls back icons', () => {
    const { buildConfiguredAdminMenus } = menuDataHelpers;
    const menus = [
      { path: '/welcome', name: 'Welcome', icon: 'welcome-orig' },
      { path: '/article', name: 'Articles', icon: 'article-orig' },
      { path: '/site', name: 'Site', icon: 'site-orig' },
    ];
    const configured = buildConfiguredAdminMenus(menus, {
      menuItems: [
        { key: 'site', name: 'Settings', icon: 'unknown', visible: true, order: 2 },
        { key: 'article', name: 'Posts', icon: 'form', visible: true, order: 1 },
        { key: 'welcome', name: 'Hidden', icon: 'smile', visible: false, order: 0 },
        { key: 'missing', name: 'Ghost', icon: 'tool', visible: true, order: 3 },
      ],
    });

    expect(configured).toHaveLength(2);
    expect(configured[0].path).toBe('/article');
    expect(configured[0].name).toBe('Posts');
    expect(configured[0].icon).not.toBe('article-orig');
    expect(configured[1].path).toBe('/site');
    expect(configured[1].name).toBe('Settings');
    expect(configured[1].icon).toBe('site-orig');
  });
});

describe('admin runtime initialState helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    historyMock.location.pathname = '/';
    sessionMocks.hasStoredAdminToken.mockReturnValue(true);
    sessionMocks.isAuthExpiredResponse.mockImplementation(
      (response: any) => response?.statusCode === 401 && response?.message === 'Unauthorized',
    );
    themeMocks.readStoredAdminThemeConfig.mockReturnValue({ preset: 'fallback' });
    themeMocks.storeAdminThemeConfig.mockImplementation((cfg: any) => ({ ...cfg, stored: true }));
  });

  it('evaluates auth-handler and theme-request guards', () => {
    const { shouldRequestAdminThemeConfig, shouldSkipInitialAuthHandlers } = initialStateHelpers;

    expect(shouldSkipInitialAuthHandlers('/user/login', true)).toBe(true);
    expect(shouldSkipInitialAuthHandlers('/init', true)).toBe(true);
    expect(shouldSkipInitialAuthHandlers('/article', false)).toBe(true);
    expect(shouldSkipInitialAuthHandlers('/article', true)).toBe(false);

    expect(shouldRequestAdminThemeConfig('/article', true)).toBe(true);
    expect(shouldRequestAdminThemeConfig('/user/login', true)).toBe(false);
    expect(shouldRequestAdminThemeConfig('/user/restore', true)).toBe(false);
    expect(shouldRequestAdminThemeConfig('/init', true)).toBe(false);
    expect(shouldRequestAdminThemeConfig('/article', false)).toBe(false);
  });

  it('handles init data transitions and auth expiry', async () => {
    const { fetchAdminInitData } = initialStateHelpers;

    apiMocks.fetchAllMeta.mockResolvedValueOnce({ statusCode: 401, message: 'Unauthorized' });
    expect(await fetchAdminInitData()).toEqual({});
    expect(sessionMocks.handleAdminAuthExpired).toHaveBeenCalledTimes(1);

    apiMocks.fetchAllMeta.mockResolvedValueOnce({ statusCode: 401, message: 'Unauthorized' });
    expect(await fetchAdminInitData({ skipAuthExpiredHandler: true })).toEqual({});
    expect(sessionMocks.handleAdminAuthExpired).toHaveBeenCalledTimes(1);

    apiMocks.fetchAllMeta.mockResolvedValueOnce({ statusCode: 233, data: { step: 1 } });
    expect(await fetchAdminInitData()).toEqual({ step: 1 });
    expect(historyMock.push).toHaveBeenCalledWith('/init');

    historyMock.location.pathname = '/init';
    apiMocks.fetchAllMeta.mockResolvedValueOnce({ statusCode: 200, data: { ok: true } });
    expect(await fetchAdminInitData()).toEqual({ ok: true });
    expect(historyMock.push).toHaveBeenCalledWith('/');

    apiMocks.fetchAllMeta.mockResolvedValueOnce({ statusCode: 500 });
    expect(await fetchAdminInitData()).toEqual({});

    apiMocks.fetchAllMeta.mockRejectedValueOnce(new Error('network'));
    expect(await fetchAdminInitData()).toEqual({});
    expect(historyMock.push).toHaveBeenCalledWith('/user/login');
  });

  it('loads layout and theme configs with fallbacks', async () => {
    const { fetchAdminLayoutData, fetchAdminThemeData } = initialStateHelpers;

    apiMocks.getAdminLayoutConfig.mockResolvedValueOnce({ data: { menuItems: [] } });
    expect(await fetchAdminLayoutData()).toEqual({ menuItems: [] });

    apiMocks.getAdminLayoutConfig.mockRejectedValueOnce(new Error('boom'));
    expect(await fetchAdminLayoutData()).toBeNull();

    expect(await fetchAdminThemeData(false)).toEqual({ preset: 'fallback' });
    expect(apiMocks.getAdminThemeConfig).not.toHaveBeenCalled();

    apiMocks.getAdminThemeConfig.mockResolvedValueOnce({
      statusCode: 200,
      data: { preset: 'custom' },
    });
    expect(await fetchAdminThemeData(true)).toEqual({ preset: 'custom', stored: true });
    expect(themeMocks.storeAdminThemeConfig).toHaveBeenCalledWith({ preset: 'custom' });

    apiMocks.getAdminThemeConfig.mockRejectedValueOnce(new Error('offline'));
    expect(await fetchAdminThemeData(true)).toEqual({ preset: 'fallback' });
  });
});
