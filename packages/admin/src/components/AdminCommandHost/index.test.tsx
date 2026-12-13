import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
  ADMIN_THEME_STORAGE_KEY,
  getAdminThemeSyncVersions,
  readStoredAdminThemeConfig,
  resetAdminThemeSyncVersions,
  storeAdminThemeConfig,
} from '@/utils/adminTheme';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mockState = {
  updateCalls: [] as Array<{
    payload: any;
    deferred: ReturnType<typeof createDeferred<any>>;
  }>,
  messageSuccessCalls: [] as string[],
  messageWarningCalls: [] as string[],
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  request: vi.fn(),
  history: {
    push: vi.fn(),
  },
}));

vi.mock('@/services/van-blog/api', () => ({
  getSiteInfo: async () => ({ statusCode: 200, data: {} }),
  updateAdminThemeConfig: (payload: any) => {
    const deferred = createDeferred<any>();
    mockState.updateCalls.push({ payload, deferred });
    return deferred.promise;
  },
}));

let AdminCommandHost: React.ComponentType<any>;

beforeAll(async () => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  AdminCommandHost = (await import('./index')).default;
}, 60000);

beforeEach(() => {
  window.localStorage.clear();
  resetAdminThemeSyncVersions();
  mockState.updateCalls = [];
  mockState.messageSuccessCalls = [];
  mockState.messageWarningCalls = [];
  storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

  vi.spyOn(message, 'success').mockImplementation(((content: any) => {
    mockState.messageSuccessCalls.push(String(content));
    return () => {};
  }) as any);
  vi.spyOn(message, 'warning').mockImplementation(((content: any) => {
    mockState.messageWarningCalls.push(String(content));
    return () => {};
  }) as any);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const openCommandPalette = () => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
  });
};

describe('AdminCommandHost preset switching (R2-A1, R2-A3)', () => {
  it('previews optimistically without writing localStorage and commits persisted state on 200', async () => {
    let runtimeState: Record<string, any> = {
      theme: 'light',
      adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      settings: {},
    };
    const setInitialState = (updater: any) => {
      runtimeState = typeof updater === 'function' ? updater(runtimeState) : updater;
    };

    render(
      <AdminCommandHost
        initialState={runtimeState}
        setInitialState={setInitialState}
        sessionUser={{ id: 0, permissions: ['all'] }}
      />,
    );

    openCommandPalette();
    const linearOption = await screen.findByText('后台风格：Linear Graphite');
    fireEvent.click(linearOption);

    // Real host must normalize config cleanly and issue updateAdminThemeConfig without ReferenceError.
    expect(mockState.updateCalls).toHaveLength(1);
    expect(mockState.updateCalls[0].payload.presetId).toBe('linear-graphite');

    // Before server responds: preview is marked unpersisted and localStorage/savedConfig stay macos-studio.
    expect(runtimeState.adminThemeConfig.presetId).toBe('linear-graphite');
    expect(runtimeState.adminThemeSavedConfig.presetId).toBe('macos-studio');
    expect(runtimeState.adminThemeSyncMeta.persisted).toBe(false);
    expect(readStoredAdminThemeConfig().presetId).toBe('macos-studio');
    expect(getAdminThemeSyncVersions().persistedVersion).toBe(0);

    await act(async () => {
      mockState.updateCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateCalls[0].payload,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(runtimeState.adminThemeSyncMeta.persisted).toBe(true);
    });
    expect(runtimeState.adminThemeSavedConfig.presetId).toBe('linear-graphite');
    expect(JSON.parse(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)!).presetId).toBe(
      'linear-graphite',
    );
    expect(getAdminThemeSyncVersions().persistedVersion).toBe(1);
  });

  it('keeps localStorage and saved baseline untouched when server rejects preset write', async () => {
    let runtimeState: Record<string, any> = {
      theme: 'light',
      adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      settings: {},
    };
    const setInitialState = (updater: any) => {
      runtimeState = typeof updater === 'function' ? updater(runtimeState) : updater;
    };

    render(
      <AdminCommandHost
        initialState={runtimeState}
        setInitialState={setInitialState}
        sessionUser={{ id: 1, permissions: ['all'] }}
      />,
    );

    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Warm Paper'));

    expect(mockState.updateCalls).toHaveLength(1);
    await act(async () => {
      mockState.updateCalls[0].deferred.resolve({
        statusCode: 403,
        message: 'forbidden',
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockState.messageWarningCalls.length).toBeGreaterThan(0);
    });
    expect(runtimeState.adminThemeSyncMeta.persisted).toBe(false);
    expect(runtimeState.adminThemeSavedConfig.presetId).toBe('macos-studio');
    expect(readStoredAdminThemeConfig().presetId).toBe('macos-studio');
    expect(getAdminThemeSyncVersions().persistedVersion).toBe(0);
  });

  it('serializes consecutive preset writes so the newer selection lands last on the server (R3-A2)', async () => {
    let runtimeState: Record<string, any> = {
      theme: 'light',
      adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
      settings: {},
    };
    const setInitialState = (updater: any) => {
      runtimeState = typeof updater === 'function' ? updater(runtimeState) : updater;
    };

    render(
      <AdminCommandHost
        initialState={runtimeState}
        setInitialState={setInitialState}
        sessionUser={{ id: 0, permissions: ['all'] }}
      />,
    );

    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Warm Paper'));
    expect(mockState.updateCalls).toHaveLength(1);
    expect(mockState.updateCalls[0].payload.presetId).toBe('warm-paper');

    // Second preset click while Warm Paper PUT is in-flight must wait in the serialized queue.
    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Linear Graphite'));
    expect(mockState.updateCalls).toHaveLength(1);
    expect(runtimeState.adminThemeConfig.presetId).toBe('linear-graphite');

    await act(async () => {
      mockState.updateCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockState.updateCalls).toHaveLength(2);
    });
    expect(mockState.updateCalls[1].payload.presetId).toBe('linear-graphite');

    await act(async () => {
      mockState.updateCalls[1].deferred.resolve({
        statusCode: 200,
        data: mockState.updateCalls[1].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(runtimeState.adminThemeConfig.presetId).toBe('linear-graphite');
    expect(runtimeState.adminThemeSavedConfig.presetId).toBe('linear-graphite');
    expect(readStoredAdminThemeConfig().presetId).toBe('linear-graphite');
  });
});
