import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import type React from 'react';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_STYLE_PRESETS, DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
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

const listeners = new Set<() => void>();
let sharedState: Record<string, any> = {};

const setSharedInitialState = (updater: any) => {
  sharedState = typeof updater === 'function' ? updater(sharedState) : updater;
  listeners.forEach((listener) => listener());
};

const getSnapshot = () => sharedState;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const mockServer = {
  putCalls: [] as Array<{
    payload: any;
    deferred: ReturnType<typeof createDeferred<any>>;
  }>,
  persistedConfig: DEFAULT_ADMIN_STYLE_CONFIG as any,
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  request: vi.fn(),
  useLocation: () => ({ search: '?type=article&id=101' }),
  history: {
    push: vi.fn(),
    replace: vi.fn(),
    listen: () => () => {},
    block: () => () => {},
  },
  useModel: (namespace: string) => {
    if (namespace !== '@@initialState') {
      return {};
    }
    const initialState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    return {
      initialState,
      setInitialState: setSharedInitialState,
    };
  },
}));

vi.mock('@ant-design/pro-layout', () => ({
  PageContainer: ({ header, children }: any) => (
    <div>
      <div data-testid="editor-header-extra">{header?.extra}</div>
      <div>{children}</div>
    </div>
  ),
}));

vi.mock('@/components/MarkdownEditor', () => ({
  default: ({ previewMode }: any) => <div data-testid="mock-markdown-editor">{previewMode}</div>,
}));

vi.mock('@/components/ArticleRevisionsDrawer', () => ({ default: () => null }));
vi.mock('@/components/EditorProfileModal', () => ({ default: () => null }));
vi.mock('@/components/PublishDraftModal', () => ({ default: () => null }));
vi.mock('@/components/Tags', () => ({ default: () => null }));
vi.mock('@/components/UpdateModal', () => ({ default: () => null }));
vi.mock('@/components/SaveTip', () => ({ SaveTip: () => 'Save' }));

vi.mock('@/services/van-blog/api', () => ({
  getAdminThemeConfig: async () => ({
    statusCode: 200,
    data: mockServer.persistedConfig,
  }),
  getSiteInfo: async () => ({ statusCode: 200, data: {} }),
  getArticleById: async () => ({
    statusCode: 200,
    data: { id: 101, title: 'Sync Test', content: '# Sync', category: 'Tech', tags: [] },
  }),
  getDraftById: async () => ({ statusCode: 200, data: null }),
  getAbout: async () => ({ statusCode: 200, data: { content: '' } }),
  getMomentById: async () => ({ statusCode: 200, data: null }),
  updateMoment: async () => ({ statusCode: 200 }),
  createMoment: async () => ({ statusCode: 200 }),
  deleteMoment: async () => ({ statusCode: 200 }),
  getDocumentById: async () => ({ statusCode: 200, data: null }),
  updateDocument: async () => ({ statusCode: 200 }),
  deleteDocument: async () => ({ statusCode: 200 }),
  updateArticle: async () => ({ statusCode: 200 }),
  updateDraft: async () => ({ statusCode: 200 }),
  updateAbout: async () => ({ statusCode: 200 }),
  deleteArticle: async () => ({ statusCode: 200 }),
  deleteDraft: async () => ({ statusCode: 200 }),
  getAllCategories: async () => ({ statusCode: 200, data: ['Tech'] }),
  getTags: async () => ({ statusCode: 200, data: [] }),
  updateAdminThemeConfig: (payload: any) => {
    const deferred = createDeferred<any>();
    mockServer.putCalls.push({ payload, deferred });
    return deferred.promise;
  },
  resetAdminThemeToDefault: () => {
    const deferred = createDeferred<any>();
    mockServer.putCalls.push({ payload: DEFAULT_ADMIN_STYLE_CONFIG, deferred });
    return deferred.promise;
  },
}));

let AdminCommandHost: React.ComponentType<any>;
let AdminStyleTab: React.ComponentType;
let EditorPage: React.ComponentType;

function ConnectedCommandHost() {
  const initialState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <AdminCommandHost
      initialState={initialState}
      setInitialState={setSharedInitialState}
      sessionUser={{ id: 0, permissions: ['all'] }}
    />
  );
}

beforeAll(async () => {
  if (typeof window.ResizeObserver === 'undefined') {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (window as any).ResizeObserver = MockResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  AdminCommandHost = (await import('@/components/AdminCommandHost')).default;
  AdminStyleTab = (await import('@/pages/SystemConfig/tabs/AdminStyle')).default;
  EditorPage = (await import('@/pages/Editor')).default;
}, 60000);

beforeEach(() => {
  window.localStorage.clear();
  resetAdminThemeSyncVersions();
  listeners.clear();
  mockServer.putCalls = [];
  mockServer.persistedConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  sharedState = {
    theme: 'light',
    adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
    adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
    settings: {},
  };
  storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

  vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
  vi.spyOn(message, 'warning').mockImplementation((() => () => {}) as any);
  vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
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

describe('Cross-entry AdminTheme write coordination (R3-A1, R3-A2, R3-A3)', () => {
  it('keeps newer workbench draft and marks dirty when an in-flight command save commits (R3-A1)', async () => {
    render(
      <>
        <ConnectedCommandHost />
        <AdminStyleTab />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Warm Paper'));
    expect(mockServer.putCalls).toHaveLength(1);
    expect(mockServer.putCalls[0].payload.presetId).toBe('warm-paper');

    // While Warm Paper PUT is in-flight, user edits workbench draft to Linear Graphite.
    fireEvent.click(screen.getByTestId('admin-preset-card-linear-graphite'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Workbench must retain linear-graphite draft, stay dirty, and revert cleanly to warm-paper.
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');
  });

  it('queues destination workbench save behind an unmounted editor PUT so newer save lands last (R3-A2)', async () => {
    const editorView = render(<EditorPage />);
    await screen.findByTestId('editor-preview-mode-switch');

    // Start PUT #1 from Editor, queue PUT #2, then navigate away before either finishes.
    fireEvent.click(screen.getByText('专注纸感'));
    fireEvent.click(screen.getByText('前台实景'));
    expect(mockServer.putCalls).toHaveLength(1);
    expect(mockServer.putCalls[0].payload.editor.previewMode).toBe('writing-paper');

    editorView.unmount();

    render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-high-contrast-mono'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));

    // Editor's in-flight PUT #1 is still running -> workbench PUT must wait in shared queue.
    expect(mockServer.putCalls).toHaveLength(1);

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Editor's queued match-site must be discarded on unmount, and high-contrast-mono dispatches LAST.
    await waitFor(() => {
      expect(mockServer.putCalls).toHaveLength(2);
    });
    expect(mockServer.putCalls[1].payload.presetId).toBe('high-contrast-mono');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[1].payload;
      mockServer.putCalls[1].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[1].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sharedState.adminThemeSavedConfig.presetId).toBe('high-contrast-mono');
    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');
  });

  it('serializes workbench save followed by command palette save cleanly with zero stale revert (R3-A3)', async () => {
    render(
      <>
        <ConnectedCommandHost />
        <AdminStyleTab />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));
    expect(mockServer.putCalls).toHaveLength(1);
    expect(mockServer.putCalls[0].payload.presetId).toBe('warm-paper');

    // While Warm Paper PUT is in flight, Command Palette picks High-Contrast Mono.
    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：High-Contrast Mono'));
    expect(mockServer.putCalls).toHaveLength(1);
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('high-contrast-mono');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockServer.putCalls).toHaveLength(2);
    });
    expect(mockServer.putCalls[1].payload.presetId).toBe('high-contrast-mono');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[1].payload;
      mockServer.putCalls[1].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[1].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(
        true,
      );
    });
    expect(sharedState.adminThemeSavedConfig.presetId).toBe('high-contrast-mono');
    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('high-contrast-mono');
  });

  it('preserves user revert over an in-flight command save while updating saved baseline (R4-A1)', async () => {
    render(
      <>
        <ConnectedCommandHost />
        <AdminStyleTab />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Warm Paper'));
    expect(mockServer.putCalls).toHaveLength(1);
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');

    // Revert in workbench while Command Palette Warm Paper save is still in flight.
    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Runtime preview must remain reverted macos-studio while saved baseline advances to warm-paper.
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    expect(sharedState.adminThemeConfig.presetId).toBe('macos-studio');
    expect(sharedState.adminThemeSavedConfig.presetId).toBe('warm-paper');
    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);
  });

  it('publishes global adminThemeSavedConfig when workbench save completes after unmount (R4-A2)', async () => {
    const view = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));
    expect(mockServer.putCalls).toHaveLength(1);

    // Navigate away while workbench save request is still in flight.
    view.unmount();

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().presetId).toBe('warm-paper');
    expect(sharedState.adminThemeSavedConfig.presetId).toBe('warm-paper');
    expect(sharedState.adminThemeSyncMeta.savedBaselineUpdated).toBe(true);
  });

  it('keeps earlier queued command save active after a newer editor task is cancelled on unmount (R4-A3)', async () => {
    const editorView = render(<EditorPage />);
    render(<ConnectedCommandHost />);
    await screen.findByTestId('editor-preview-mode-switch');

    // A: Command Palette starts Warm Paper; B: Command Palette queues Linear Graphite.
    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Warm Paper'));
    openCommandPalette();
    fireEvent.click(await screen.findByText('后台风格：Linear Graphite'));

    // C: Editor queues a preview write after B, then unmounts (cancelling C).
    fireEvent.click(screen.getByText('专注纸感'));
    editorView.unmount();

    expect(mockServer.putCalls).toHaveLength(1);
    expect(mockServer.putCalls[0].payload.presetId).toBe('warm-paper');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Cancelling C must NOT cancel still-valid B (Linear Graphite).
    await waitFor(() => {
      expect(mockServer.putCalls).toHaveLength(2);
    });
    expect(mockServer.putCalls[1].payload.presetId).toBe('linear-graphite');

    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[1].payload;
      mockServer.putCalls[1].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[1].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(sharedState.adminThemeConfig.presetId).toBe('linear-graphite');
    expect(sharedState.adminThemeSavedConfig.presetId).toBe('linear-graphite');
    expect(readStoredAdminThemeConfig().presetId).toBe('linear-graphite');
  });

  it('updates a newly mounted workbench instance baseline when a previous instance save commits (R5-A1)', async () => {
    const view1 = render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    fireEvent.click(screen.getByTestId('admin-preset-card-warm-paper'));
    fireEvent.click(screen.getByTestId('admin-style-save-btn'));
    expect(mockServer.putCalls).toHaveLength(1);

    // Unmount instance #1 before its PUT resolves and mount fresh instance #2 whose GET sees pre-commit macos-studio.
    view1.unmount();

    render(<AdminStyleTab />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('macos-studio');
    });

    // Previous instance's Warm Paper save completes 200 -> instance #2 must receive the updated saved baseline.
    await act(async () => {
      mockServer.persistedConfig = mockServer.putCalls[0].payload;
      mockServer.putCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockServer.putCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect((screen.getByTestId('admin-style-revert-btn') as HTMLButtonElement).disabled).toBe(false);

    // Picking Linear Graphite and clicking Revert in instance #2 must revert to Warm Paper, never stale macos-studio.
    fireEvent.click(screen.getByTestId('admin-preset-card-linear-graphite'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('linear-graphite');

    fireEvent.click(screen.getByTestId('admin-style-revert-btn'));
    expect(screen.getByTestId('admin-style-active-preset').textContent).toBe('warm-paper');
    expect(readStoredAdminThemeConfig().presetId).toBe('warm-paper');
  });
});
