import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message, Modal } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_STYLE_PRESETS, DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
  markAdminThemePersisted,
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
  search: '?type=article&id=101',
  theme: 'light',
  adminThemeConfig: DEFAULT_ADMIN_STYLE_CONFIG,
  adminThemeSavedConfig: DEFAULT_ADMIN_STYLE_CONFIG,
  updateThemeCalls: [] as Array<{
    payload: any;
    deferred: ReturnType<typeof createDeferred<any>>;
  }>,
  latestPreviewModeRendered: '' as string,
  setInitialStateCalls: [] as any[],
  messageErrorCalls: [] as string[],
  draftData: {
    id: 202,
    title: 'Test Draft',
    content: '# Draft Hello',
    category: 'Tech',
    tags: [],
    contentFormat: 'markdown',
  } as any,
  updateDraftCalls: [] as Array<{ id: any; payload: any }>,
  updateDraftResult: { statusCode: 200 } as any,
  publishBeforeHook: undefined as undefined | (() => Promise<boolean | void>),
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  request: vi.fn(),
  useLocation: () => ({ search: mockState.search }),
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
    return {
      initialState: {
        theme: mockState.theme,
        adminThemeConfig: mockState.adminThemeConfig,
        adminThemeSavedConfig: mockState.adminThemeSavedConfig,
      },
      setInitialState: (updater: any) => {
        const prev = {
          theme: mockState.theme,
          adminThemeConfig: mockState.adminThemeConfig,
          adminThemeSavedConfig: mockState.adminThemeSavedConfig,
        };
        const next = typeof updater === 'function' ? updater(prev) : updater;
        mockState.setInitialStateCalls.push(next);
        if (next?.adminThemeConfig) {
          mockState.adminThemeConfig = next.adminThemeConfig;
        }
        if (next?.adminThemeSavedConfig) {
          mockState.adminThemeSavedConfig = next.adminThemeSavedConfig;
        }
      },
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
  default: ({ previewMode }: any) => {
    mockState.latestPreviewModeRendered = previewMode || '';
    return <div data-testid="mock-markdown-editor">{previewMode}</div>;
  },
}));

vi.mock('@/components/ArticleRevisionsDrawer', () => ({ default: () => null }));
vi.mock('@/components/EditorProfileModal', () => ({ default: () => null }));
vi.mock('@/components/PublishDraftModal', () => ({
  default: ({ onBeforePublish }: any) => {
    mockState.publishBeforeHook = onBeforePublish;
    return <button type="button" data-testid="mock-publish-draft-trigger">Publish</button>;
  },
}));
vi.mock('@/components/Tags', () => ({ default: () => null }));
vi.mock('@/components/UpdateModal', () => ({ default: () => null }));
vi.mock('@/components/SaveTip', () => ({ SaveTip: () => 'Save' }));

vi.mock('@/services/van-blog/api', () => ({
  getArticleById: async () => ({
    statusCode: 200,
    data: {
      id: 101,
      title: 'Test Article',
      content: '# Hello',
      category: 'Tech',
      tags: [],
    },
  }),
  getDraftById: async () => ({ statusCode: 200, data: mockState.draftData }),
  getAbout: async () => ({ statusCode: 200, data: { content: '' } }),
  getMomentById: async () => ({ statusCode: 200, data: null }),
  updateMoment: async () => ({ statusCode: 200 }),
  createMoment: async () => ({ statusCode: 200 }),
  deleteMoment: async () => ({ statusCode: 200 }),
  getDocumentById: async () => ({ statusCode: 200, data: null }),
  updateDocument: async () => ({ statusCode: 200 }),
  deleteDocument: async () => ({ statusCode: 200 }),
  getSiteInfo: async () => ({ statusCode: 200, data: {} }),
  updateArticle: async () => ({ statusCode: 200 }),
  updateDraft: async (id: any, payload: any) => {
    mockState.updateDraftCalls.push({ id, payload });
    return mockState.updateDraftResult;
  },
  updateAbout: async () => ({ statusCode: 200 }),
  deleteArticle: async () => ({ statusCode: 200 }),
  deleteDraft: async () => ({ statusCode: 200 }),
  getAllCategories: async () => ({ statusCode: 200, data: ['Tech'] }),
  getTags: async () => ({ statusCode: 200, data: [] }),
  updateAdminThemeConfig: (payload: any) => {
    const deferred = createDeferred<any>();
    mockState.updateThemeCalls.push({ payload, deferred });
    return deferred.promise;
  },
}));

let EditorPage: React.ComponentType;

beforeAll(async () => {
  if (typeof window.ResizeObserver === 'undefined') {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (window as any).ResizeObserver = MockResizeObserver;
  }
  EditorPage = (await import('./index')).default;
}, 60000);

beforeEach(() => {
  window.localStorage.clear();
  resetAdminThemeSyncVersions();
  mockState.search = '?type=article&id=101';
  mockState.theme = 'light';
  mockState.adminThemeConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  mockState.adminThemeSavedConfig = DEFAULT_ADMIN_STYLE_CONFIG;
  mockState.updateThemeCalls = [];
  mockState.latestPreviewModeRendered = '';
  mockState.setInitialStateCalls = [];
  mockState.messageErrorCalls = [];
  mockState.draftData = {
    id: 202,
    title: 'Test Draft',
    content: '# Draft Hello',
    category: 'Tech',
    tags: [],
    contentFormat: 'markdown',
  };
  mockState.updateDraftCalls = [];
  mockState.updateDraftResult = { statusCode: 200 };
  mockState.publishBeforeHook = undefined;
  storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

  vi.spyOn(message, 'error').mockImplementation(((content: any) => {
    mockState.messageErrorCalls.push(String(content));
    return () => {};
  }) as any);
  vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
  vi.spyOn(message, 'warning').mockImplementation((() => () => {}) as any);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('Editor preview mode serialization (R1-A5, R2-A4)', () => {
  it('serializes rapid preview switches so intermediate responses never overwrite newer clicks', async () => {
    render(<EditorPage />);

    const switcher = await screen.findByTestId('editor-preview-mode-switch');
    expect(switcher).toBeTruthy();

    // First click dispatches writing-paper immediately.
    fireEvent.click(screen.getByText('专注纸感'));
    expect(mockState.updateThemeCalls).toHaveLength(1);
    expect(mockState.updateThemeCalls[0].payload.editor.previewMode).toBe('writing-paper');

    // Second click while first request is still pending queues match-site instead of racing.
    fireEvent.click(screen.getByText('前台实景'));
    expect(mockState.updateThemeCalls).toHaveLength(1);
    expect(mockState.latestPreviewModeRendered).toBe('match-site');
    // Unconfirmed optimistic click must not persist to localStorage until server confirms 200.
    expect(readStoredAdminThemeConfig().editor.previewMode).toBe('follow-admin');

    // PUT #1 (writing-paper) settles 200 -> saved baseline advances to writing-paper while match-site preview stays active.
    await act(async () => {
      mockState.updateThemeCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateThemeCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockState.updateThemeCalls).toHaveLength(2);
    });
    expect(mockState.updateThemeCalls[1].payload.editor.previewMode).toBe('match-site');
    expect(readStoredAdminThemeConfig().editor.previewMode).toBe('writing-paper');
    expect(mockState.latestPreviewModeRendered).toBe('match-site');

    await act(async () => {
      mockState.updateThemeCalls[1].deferred.resolve({
        statusCode: 200,
        data: mockState.updateThemeCalls[1].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().editor.previewMode).toBe('match-site');
    expect(mockState.adminThemeConfig.editor.previewMode).toBe('match-site');
    expect(mockState.latestPreviewModeRendered).toBe('match-site');
  });

  it('drops queued stale theme writes after unmount or external theme saves (R2-A4)', async () => {
    const highContrast = ADMIN_STYLE_PRESETS.find((item) => item.id === 'high-contrast-mono')!.config;

    // 1. Navigating away after queuing a second click cancels the queued PUT and avoids overwriting a newer page save.
    const view1 = render(<EditorPage />);
    await screen.findByTestId('editor-preview-mode-switch');

    fireEvent.click(screen.getByText('专注纸感'));
    fireEvent.click(screen.getByText('前台实景'));
    expect(mockState.updateThemeCalls).toHaveLength(1);

    view1.unmount();

    // User saves high-contrast-mono on the destination page before PUT #1 settles.
    storeAdminThemeConfig(highContrast);
    markAdminThemePersisted();

    await act(async () => {
      mockState.updateThemeCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateThemeCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockState.updateThemeCalls).toHaveLength(1);
    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');

    // 2. Even while still mounted, an external persisted theme save invalidates queued stale payloads.
    mockState.updateThemeCalls = [];
    render(<EditorPage />);
    await screen.findByTestId('editor-preview-mode-switch');

    fireEvent.click(screen.getByText('专注纸感'));
    fireEvent.click(screen.getByText('前台实景'));
    expect(mockState.updateThemeCalls).toHaveLength(1);

    storeAdminThemeConfig(highContrast);
    markAdminThemePersisted();

    await act(async () => {
      mockState.updateThemeCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateThemeCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockState.updateThemeCalls).toHaveLength(1);
    expect(readStoredAdminThemeConfig().presetId).toBe('high-contrast-mono');
  });

  it('commits intermediate 200 baseline when a subsequent queued preview PUT fails (R3-A4)', async () => {
    render(<EditorPage />);
    await screen.findByTestId('editor-preview-mode-switch');

    fireEvent.click(screen.getByText('专注纸感'));
    fireEvent.click(screen.getByText('前台实景'));
    expect(mockState.updateThemeCalls).toHaveLength(1);

    // PUT #1 (writing-paper) succeeds 200 while match-site is queued next.
    await act(async () => {
      mockState.updateThemeCalls[0].deferred.resolve({
        statusCode: 200,
        data: mockState.updateThemeCalls[0].payload,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockState.updateThemeCalls).toHaveLength(2);
    });
    expect(readStoredAdminThemeConfig().editor.previewMode).toBe('writing-paper');
    expect(mockState.adminThemeSavedConfig.editor.previewMode).toBe('writing-paper');
    expect(mockState.latestPreviewModeRendered).toBe('match-site');

    // PUT #2 (match-site) fails -> saved baseline & localStorage must remain writing-paper, never follow-admin.
    await act(async () => {
      mockState.updateThemeCalls[1].deferred.resolve({
        statusCode: 403,
        message: 'forbidden',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(readStoredAdminThemeConfig().editor.previewMode).toBe('writing-paper');
    expect(mockState.adminThemeSavedConfig.editor.previewMode).toBe('writing-paper');
    expect(mockState.adminThemeConfig.editor.previewMode).toBe('match-site');
    expect(mockState.latestPreviewModeRendered).toBe('match-site');
  });
});

describe('Editor contentFormat switching (Feature B)', () => {
  it('switches between Markdown and single-file HTML editors and confirms downgrade back to Markdown', async () => {
    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);

    render(<EditorPage />);

    const formatSwitcher = await screen.findByTestId('editor-content-format-switch');
    expect(formatSwitcher).toBeTruthy();
    expect(screen.getByTestId('mock-markdown-editor')).toBeTruthy();
    expect(screen.getByTestId('editor-preview-mode-switch')).toBeTruthy();

    // Switch to single-file HTML mode: shows HtmlArticleEditor and hides Markdown preview mode switcher.
    fireEvent.click(screen.getByText('单页 HTML'));

    const htmlTextarea = (await screen.findByTestId(
      'html-article-textarea',
    )) as HTMLTextAreaElement;
    expect(screen.getByTestId('html-article-editor')).toBeTruthy();
    expect(screen.queryByTestId('editor-preview-mode-switch')).toBeNull();

    const sampleHtml = '<!doctype html><html><body><p>HTML App</p></body></html>';
    fireEvent.change(htmlTextarea, { target: { value: sampleHtml } });
    expect(htmlTextarea.value).toBe(sampleHtml);

    // Clicking Markdown when HTML content is non-empty opens a confirmation modal.
    fireEvent.click(screen.getByText('Markdown'));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '确认切换为 Markdown 格式？',
        okText: '确认切换',
      }),
    );
    expect(screen.getByTestId('html-article-editor')).toBeTruthy();

    await act(async () => {
      confirmSpy.mock.calls[0][0].onOk?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId('mock-markdown-editor')).toBeTruthy();
    });
    expect(screen.getByTestId('editor-preview-mode-switch')).toBeTruthy();
    const cachedRaw = window.localStorage.getItem('article-101');
    expect(cachedRaw).toBeTruthy();
    expect(JSON.parse(cachedRaw!)).toEqual(
      expect.objectContaining({
        content: sampleHtml,
        contentFormat: 'markdown',
      }),
    );
  });

  it('saves unsaved HTML format changes before draft scheduling/publishing and aborts if save fails', async () => {
    mockState.search = '?type=draft&id=202';
    render(<EditorPage />);

    const formatSwitcher = await screen.findByTestId('editor-content-format-switch');
    expect(formatSwitcher).toBeTruthy();

    fireEvent.click(screen.getByText('单页 HTML'));
    const htmlTextarea = (await screen.findByTestId(
      'html-article-textarea',
    )) as HTMLTextAreaElement;
    const editedHtml = '<!doctype html><html><body><div>Unsaved Scheduled HTML</div></body></html>';
    fireEvent.change(htmlTextarea, { target: { value: editedHtml } });

    expect(window.localStorage.getItem('draft-202')).toBeTruthy();
    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    expect(dropdownBtn).toBeTruthy();
    fireEvent.click(dropdownBtn);
    await waitFor(() => {
      expect(typeof mockState.publishBeforeHook).toBe('function');
    });

    // When draft save fails, pre-publish hook rejects so scheduling aborts cleanly.
    mockState.updateDraftResult = { statusCode: 500, message: 'save failed' };
    await expect(mockState.publishBeforeHook!()).rejects.toThrow('save failed');
    expect(window.localStorage.getItem('draft-202')).toBeTruthy();

    // When draft save succeeds, content + contentFormat persist and local cache clears.
    mockState.updateDraftResult = { statusCode: 200 };
    await act(async () => {
      await expect(mockState.publishBeforeHook!()).resolves.toBe(true);
    });
    expect(mockState.updateDraftCalls.at(-1)).toEqual({
      id: 202,
      payload: { content: editedHtml, contentFormat: 'html' },
    });
    expect(window.localStorage.getItem('draft-202')).toBeNull();
  });

  it('clears localStorage cacheKey on editor Reset so discarded edits never return on remount', async () => {
    window.localStorage.setItem(
      'article-101',
      JSON.stringify({
        content: '<h1>Stale Cached HTML</h1>',
        contentFormat: 'html',
        time: Date.now() + 86400000,
      }),
    );

    const { unmount } = render(<EditorPage />);
    const textarea = (await screen.findByTestId('html-article-textarea')) as HTMLTextAreaElement;
    expect(textarea.value).toBe('<h1>Stale Cached HTML</h1>');

    // Open the action dropdown menu and trigger the reset action.
    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    expect(dropdownBtn).toBeTruthy();
    fireEvent.click(dropdownBtn);
    const resetItem = await screen.findByText('重置');
    fireEvent.click(resetItem);

    await waitFor(() => {
      expect(window.localStorage.getItem('article-101')).toBeNull();
      expect(screen.getByTestId('mock-markdown-editor')).toBeTruthy();
    });

    unmount();
    render(<EditorPage />);
    expect(await screen.findByTestId('mock-markdown-editor')).toBeTruthy();
    expect(screen.queryByTestId('html-article-textarea')).toBeNull();
  });
});
