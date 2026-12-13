import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_STYLE_PRESETS, DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
  ADMIN_THEME_STORAGE_KEY,
  readStoredAdminThemeConfig,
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

const getPresetConfig = (presetId: string) => {
  const found = ADMIN_STYLE_PRESETS.find((item) => item.id === presetId);
  if (!found) {
    throw new Error(`Missing admin preset: ${presetId}`);
  }
  return found.config;
};

const mockState = {
  theme: 'light',
  adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
  siteInfo: { styleConfig: undefined },
  setInitialStateCalls: [] as any[],
  messageErrorCalls: [] as string[],
  messageSuccessCalls: [] as string[],
  getAdminThemeConfig: async (): Promise<any> => ({
    statusCode: 200,
    data: DEFAULT_ADMIN_STYLE_CONFIG,
  }),
  getSiteInfo: async (): Promise<any> => ({ statusCode: 200, data: {} }),
  updateAdminThemeConfig: async (payload: any): Promise<any> => ({
    statusCode: 200,
    data: payload,
  }),
  resetAdminThemeToDefault: async (): Promise<any> => ({
    statusCode: 200,
    data: DEFAULT_ADMIN_STYLE_CONFIG,
  }),
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  request: vi.fn(),
  useModel: (namespace: string) => {
    if (namespace !== '@@initialState') {
      return {};
    }
    return {
      initialState: {
        theme: mockState.theme,
        adminThemeConfig: mockState.adminThemeConfig,
        siteInfo: mockState.siteInfo,
      },
      setInitialState: (updater: any) => {
        const prev = {
          theme: mockState.theme,
          adminThemeConfig: mockState.adminThemeConfig,
          siteInfo: mockState.siteInfo,
        };
        const next = typeof updater === 'function' ? updater(prev) : updater;
        mockState.setInitialStateCalls.push(next);
        if (next?.adminThemeConfig) {
          mockState.adminThemeConfig = next.adminThemeConfig;
        }
        if (next?.theme) {
          mockState.theme = next.theme;
        }
      },
    };
  },
}));

vi.mock('@/services/van-blog/api', () => ({
  getAdminThemeConfig: () => mockState.getAdminThemeConfig(),
  getSiteInfo: () => mockState.getSiteInfo(),
  updateAdminThemeConfig: (payload: any) => mockState.updateAdminThemeConfig(payload),
  resetAdminThemeToDefault: () => mockState.resetAdminThemeToDefault(),
}));

let AdminStyleTab: React.ComponentType;
let applyThemeToDocument: (
  theme: string | null | undefined,
  adminThemeConfig?: unknown,
  options?: { persist?: boolean },
) => unknown;

beforeAll(async () => {
  if (typeof window.ResizeObserver === 'undefined') {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (window as any).ResizeObserver = MockResizeObserver;
  }
  AdminStyleTab = (await import('./AdminStyle')).default;
  applyThemeToDocument = (await import('@/services/van-blog/theme')).applyThemeToDocument;
}, 60000);

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-admin-preset');
  mockState.theme = 'light';
  mockState.adminThemeConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  mockState.siteInfo = { styleConfig: undefined };
  mockState.setInitialStateCalls = [];
  mockState.messageErrorCalls = [];
  mockState.messageSuccessCalls = [];
  mockState.getAdminThemeConfig = async () => ({
    statusCode: 200,
    data: DEFAULT_ADMIN_STYLE_CONFIG,
  });
  mockState.getSiteInfo = async () => ({ statusCode: 200, data: {} });
  mockState.updateAdminThemeConfig = async (payload: any) => ({
    statusCode: 200,
    data: payload,
  });
  mockState.resetAdminThemeToDefault = async () => ({
    statusCode: 200,
    data: DEFAULT_ADMIN_STYLE_CONFIG,
  });

  vi.spyOn(message, 'error').mockImplementation(((content: any) => {
    mockState.messageErrorCalls.push(String(content));
    return () => {};
  }) as any);
  vi.spyOn(message, 'success').mockImplementation(((content: any) => {
    mockState.messageSuccessCalls.push(String(content));
    return () => {};
  }) as any);
  vi.spyOn(message, 'info').mockImplementation((() => () => {}) as any);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('AdminStyleTab state synchronization and safety', () => {
  it('preserves newer draft edits when an older save request resolves (R1-A1)', async () => {
    const warmPaper = getPresetConfig('warm-paper');
    const saveDeferred = createDeferred<any>();
    mockState.updateAdminThemeConfig = () => saveDeferred.promise;

    render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');

    fireEvent.click(screen.getByTestId('admin-style-save-btn'));

    // Edit to another preset while the first save request is still pending.
    fireEvent.click(screen.getByTestId('admin-preset-card-linear-graphite'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');

    await act(async () => {
      saveDeferred.resolve({ statusCode: 200, data: warmPaper });
      await Promise.resolve();
    });

    // Newer draft must remain active and dirty; revert should fall back to warm-paper baseline.
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');
  });

  it('ignores initial load completion after unmount (R1-A2)', async () => {
    const loadDeferred = createDeferred<any>();
    const linearGraphite = getPresetConfig('linear-graphite');
    storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);
    mockState.getAdminThemeConfig = () => loadDeferred.promise;

    const view = render(<AdminStyleTab />);
    view.unmount();

    await act(async () => {
      loadDeferred.resolve({ statusCode: 200, data: linearGraphite });
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().presetId).toBe('macos-studio');
    expect(mockState.setInitialStateCalls).toHaveLength(0);
    expect(document.documentElement.getAttribute('data-admin-preset')).not.toBe('linear-graphite');
  });

  it('does not revert external initialState updates on unmount while reverting owned drafts (R1-A3)', async () => {
    const highContrast = getPresetConfig('high-contrast-mono');

    // 1. Owned dirty draft should revert cleanly on unmount.
    const ownedView = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });
    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(document.documentElement.getAttribute('data-admin-preset')).toBe('warm-paper');
    ownedView.unmount();
    expect(document.documentElement.getAttribute('data-admin-preset')).toBe('macos-studio');

    // 2. External update after mounting should take ownership and remain after unmount.
    mockState.setInitialStateCalls = [];
    const externalView = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    mockState.adminThemeConfig = highContrast;
    externalView.rerender(<AdminStyleTab />);

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe(
        'high-contrast-mono',
      );
    });

    const callsBeforeUnmount = mockState.setInitialStateCalls.length;
    externalView.unmount();

    expect(mockState.setInitialStateCalls.length).toBe(callsBeforeUnmount);
    expect(mockState.adminThemeConfig.presetId).toBe('high-contrast-mono');
  });

  it('rejects HTTP error payloads cleanly for both save and reset (R1-A4)', async () => {
    const warmPaper = getPresetConfig('warm-paper');
    mockState.getAdminThemeConfig = async () => ({ statusCode: 200, data: warmPaper });
    mockState.adminThemeConfig = warmPaper;
    storeAdminThemeConfig(warmPaper);

    mockState.updateAdminThemeConfig = async () => ({ statusCode: 401, message: 'unauthorized' });
    mockState.resetAdminThemeToDefault = async () => ({ statusCode: 500, message: 'db error' });

    render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');
    });

    // Attempt save -> rejected -> draft stays dirty and localStorage stays at saved warm-paper.
    fireEvent.click(screen.getByTestId('admin-preset-card-linear-graphite'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));

    await waitFor(() => {
      expect(mockState.messageErrorCalls).toContain('unauthorized');
    });
    expect(readStoredAdminThemeConfig().presetId).toBe('warm-paper');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);

    // Attempt reset -> rejected -> baseline must remain warm-paper, not macos-studio.
    fireEvent.click(screen.getByTestId('admin-style-reset-default-btn'));
    await waitFor(() => {
      expect(mockState.messageErrorCalls).toContain('db error');
    });
    expect(readStoredAdminThemeConfig().presetId).toBe('warm-paper');

    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');
  });

  it('does not leak live workbench previews or ThemeSync calls into localStorage (R1-A6)', async () => {
    const warmPaper = getPresetConfig('warm-paper');
    const linearGraphite = getPresetConfig('linear-graphite');
    storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

    render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(document.documentElement.getAttribute('data-admin-preset')).toBe('warm-paper');
    expect(JSON.parse(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)!).presetId).toBe(
      'macos-studio',
    );

    // Non-persisting ThemeSync path must update DOM variables without touching localStorage.
    applyThemeToDocument('light', linearGraphite, { persist: false });
    expect(document.documentElement.getAttribute('data-admin-preset')).toBe('linear-graphite');
    expect(JSON.parse(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)!).presetId).toBe(
      'macos-studio',
    );

    // Explicit save commits to server and persists to localStorage.
    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)!).presetId).toBe(
        'warm-paper',
      );
    });
  });
});
