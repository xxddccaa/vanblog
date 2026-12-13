import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_STYLE_PRESETS, DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
  ADMIN_THEME_STORAGE_KEY,
  bumpAdminThemeRuntimeVersion,
  getAdminThemeSyncVersions,
  markAdminThemePersisted,
  readStoredAdminThemeConfig,
  resetAdminThemeSyncVersions,
  storeAdminThemeConfig,
  type AdminThemeSyncMeta,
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
  adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
  adminThemeSyncMeta: undefined as AdminThemeSyncMeta | undefined,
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
        adminThemeSavedConfig: mockState.adminThemeSavedConfig,
        adminThemeSyncMeta: mockState.adminThemeSyncMeta,
        siteInfo: mockState.siteInfo,
      },
      setInitialState: (updater: any) => {
        const prev = {
          theme: mockState.theme,
          adminThemeConfig: mockState.adminThemeConfig,
          adminThemeSavedConfig: mockState.adminThemeSavedConfig,
          adminThemeSyncMeta: mockState.adminThemeSyncMeta,
          siteInfo: mockState.siteInfo,
        };
        const next = typeof updater === 'function' ? updater(prev) : updater;
        mockState.setInitialStateCalls.push(next);
        if (next?.adminThemeConfig) {
          mockState.adminThemeConfig = next.adminThemeConfig;
        }
        if (next?.adminThemeSavedConfig) {
          mockState.adminThemeSavedConfig = next.adminThemeSavedConfig;
        }
        if ('adminThemeSyncMeta' in (next || {})) {
          mockState.adminThemeSyncMeta = next.adminThemeSyncMeta;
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
  resetAdminThemeSyncVersions();
  document.documentElement.removeAttribute('data-admin-preset');
  mockState.theme = 'light';
  mockState.adminThemeConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  mockState.adminThemeSavedConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  mockState.adminThemeSyncMeta = undefined;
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

    // 2. External confirmed update after mounting should take ownership and remain after unmount.
    mockState.setInitialStateCalls = [];
    const externalView = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    const versions = markAdminThemePersisted();
    mockState.adminThemeConfig = highContrast;
    mockState.adminThemeSavedConfig = highContrast;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: true,
      ...versions,
    };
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
    mockState.adminThemeSavedConfig = warmPaper;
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

  it('does not overwrite newer external confirmed saves with a stale initial GET response (R2-A2)', async () => {
    const highContrast = getPresetConfig('high-contrast-mono');
    const warmPaper = getPresetConfig('warm-paper');
    const loadDeferred = createDeferred<any>();
    mockState.getAdminThemeConfig = () => loadDeferred.promise;

    const view = render(<AdminStyleTab />);

    // Case 1: External actor saves high-contrast-mono while initial GET is still pending (even with a local draft too).
    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');

    const versions = markAdminThemePersisted();
    storeAdminThemeConfig(highContrast);
    mockState.adminThemeConfig = highContrast;
    mockState.adminThemeSavedConfig = highContrast;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: true,
      ...versions,
    };
    view.rerender(<AdminStyleTab />);

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe(
        'high-contrast-mono',
      );
    });

    // Late GET resolves old macos-studio -> must be ignored so saved baseline & localStorage stay high-contrast-mono.
    await act(async () => {
      loadDeferred.resolve({ statusCode: 200, data: DEFAULT_ADMIN_STYLE_CONFIG });
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('high-contrast-mono');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(true);

    // Switching draft and reverting must fall back to high-contrast-mono, never old macos-studio.
    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe(warmPaper.presetId);
    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('high-contrast-mono');
  });

  it('treats external unpersisted previews as dirty drafts until explicitly confirmed as saved (R2-A3)', async () => {
    const linearGraphite = getPresetConfig('linear-graphite');
    const warmPaper = getPresetConfig('warm-paper');
    storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

    const view = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    // Simulate external optimistic preview (e.g. Command Palette before server confirmation).
    const previewRuntimeVersion = bumpAdminThemeRuntimeVersion();
    mockState.adminThemeConfig = linearGraphite;
    mockState.adminThemeSavedConfig = DEFAULT_ADMIN_STYLE_CONFIG;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: false,
      runtimeVersion: previewRuntimeVersion,
      persistedVersion: getAdminThemeSyncVersions().persistedVersion,
    };
    view.rerender(<AdminStyleTab />);

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');
    });
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);
    expect(readStoredAdminThemeConfig().presetId).toBe('macos-studio');

    // Modifying & reverting after unconfirmed external preview must restore original macos-studio and NOT leak preview into localStorage.
    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe(warmPaper.presetId);
    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    expect(readStoredAdminThemeConfig().presetId).toBe('macos-studio');

    // Now simulate an external preview followed by confirmed save for linear-graphite.
    const nextPreviewVersion = bumpAdminThemeRuntimeVersion();
    mockState.adminThemeConfig = linearGraphite;
    mockState.adminThemeSavedConfig = DEFAULT_ADMIN_STYLE_CONFIG;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: false,
      runtimeVersion: nextPreviewVersion,
      persistedVersion: getAdminThemeSyncVersions().persistedVersion,
    };
    view.rerender(<AdminStyleTab />);
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);

    const committedVersions = markAdminThemePersisted();
    storeAdminThemeConfig(linearGraphite);
    mockState.adminThemeConfig = linearGraphite;
    mockState.adminThemeSavedConfig = linearGraphite;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: true,
      ...committedVersions,
    };
    view.rerender(<AdminStyleTab />);

    await waitFor(() => {
      expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(
        true,
      );
    });
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');
  });

  it('ignores stale workbench save resolution when a newer external save already committed (R3-A3)', async () => {
    const highContrast = getPresetConfig('high-contrast-mono');
    const warmPaper = getPresetConfig('warm-paper');
    const saveDeferred = createDeferred<any>();
    mockState.updateAdminThemeConfig = () => saveDeferred.promise;

    const view = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));

    // While workbench warm-paper save is pending, an external save commits high-contrast-mono.
    const versions = markAdminThemePersisted();
    storeAdminThemeConfig(highContrast);
    mockState.adminThemeConfig = highContrast;
    mockState.adminThemeSavedConfig = highContrast;
    mockState.adminThemeSyncMeta = {
      source: 'command-palette',
      persisted: true,
      savedBaselineUpdated: true,
      ...versions,
    };
    view.rerender(<AdminStyleTab />);

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe(
        'high-contrast-mono',
      );
    });

    // Stale warm-paper response arrives later -> must NOT overwrite high-contrast-mono baseline or mark dirty.
    await act(async () => {
      saveDeferred.resolve({ statusCode: 200, data: warmPaper });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');
    expect(mockState.adminThemeSavedConfig.presetId).toBe('high-contrast-mono');
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('high-contrast-mono');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(true);
  });
});
