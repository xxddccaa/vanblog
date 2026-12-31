import { EditorView } from '@codemirror/view';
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
  articleData: {
    id: 101,
    title: 'Test Article',
    content: '# Hello',
    category: 'Tech',
    tags: [],
  } as any,
  getArticleByIdImpl: undefined as undefined | ((id: any) => Promise<any>),
  getMomentByIdImpl: undefined as undefined | ((id: any) => Promise<any>),
  createMomentImpl: undefined as undefined | ((payload: any) => Promise<any>),
  updateArticleCalls: [] as Array<{ id: any; payload: any }>,
  updateArticleResult: { statusCode: 200 } as any,
  updateArticleImpl: undefined as undefined | ((id: any, payload: any) => Promise<any>),
  updateModalOnFinish: undefined as undefined | (() => void),
  editorProfileProps: undefined as
    | undefined
    | { value: any; setValue: (next: any) => void },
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
  updateDraftImpl: undefined as undefined | ((id: any, payload: any) => Promise<any>),
  publishBeforeHook: undefined as undefined | (() => Promise<boolean | void>),
  publishOnFinish: undefined as undefined | ((result?: any) => void),
  historyBlockImpl: undefined as undefined | ((blocker: any) => () => void),
};

const historyMock = {
  push: vi.fn(),
  replace: vi.fn(),
  go: vi.fn(),
  listen: () => () => {},
  block: (blocker: any) => (mockState.historyBlockImpl ? mockState.historyBlockImpl(blocker) : () => {}),
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  request: vi.fn(),
  useLocation: () => ({ search: mockState.search }),
  history: historyMock,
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
  default: ({ previewMode, value, onChange }: any) => {
    mockState.latestPreviewModeRendered = previewMode || '';
    return (
      <div data-testid="mock-markdown-editor">
        <span>{previewMode}</span>
        <textarea
          data-testid="mock-markdown-input"
          value={value || ''}
          onChange={(e) => onChange?.(e.target.value)}
        />
      </div>
    );
  },
}));

vi.mock('@/components/ArticleRevisionsDrawer', () => ({ default: () => null }));
vi.mock('@/components/AiWritingAssistant', () => ({ default: () => null }));
vi.mock('@/components/PrePublishPreflightDrawer', () => ({ default: () => null }));
vi.mock('@/components/EditorProfileModal', () => ({
  default: (props: any) => {
    mockState.editorProfileProps = { value: props.value, setValue: props.setValue };
    return null;
  },
}));
vi.mock('@/components/PublishDraftModal', () => ({
  default: ({ onBeforePublish, onFinish }: any) => {
    mockState.publishBeforeHook = onBeforePublish;
    mockState.publishOnFinish = onFinish;
    return <button type="button" data-testid="mock-publish-draft-trigger">Publish</button>;
  },
}));
vi.mock('@/components/Tags', () => ({ default: () => null }));
vi.mock('@/components/UpdateModal', () => ({
  default: ({ onFinish }: any) => {
    mockState.updateModalOnFinish = onFinish;
    return (
      <button type="button" data-testid="mock-update-modal-finish" onClick={() => onFinish?.()}>
        修改信息
      </button>
    );
  },
}));
vi.mock('@/components/SaveTip', () => ({ SaveTip: () => 'Save' }));

vi.mock('@/services/van-blog/api', () => ({
  getArticleById: async (id: any) =>
    mockState.getArticleByIdImpl
      ? mockState.getArticleByIdImpl(id)
      : {
          statusCode: 200,
          data: mockState.articleData,
        },
  getDraftById: async () => ({ statusCode: 200, data: mockState.draftData }),
  getAbout: async () => ({ statusCode: 200, data: { content: '' } }),
  getMomentById: async (id: any) =>
    mockState.getMomentByIdImpl
      ? mockState.getMomentByIdImpl(id)
      : { statusCode: 200, data: null },
  updateMoment: async () => ({ statusCode: 200 }),
  createMoment: async (payload: any) =>
    mockState.createMomentImpl ? mockState.createMomentImpl(payload) : { statusCode: 200 },
  deleteMoment: async () => ({ statusCode: 200 }),
  getDocumentById: async () => ({ statusCode: 200, data: null }),
  updateDocument: async () => ({ statusCode: 200 }),
  deleteDocument: async () => ({ statusCode: 200 }),
  getSiteInfo: async () => ({ statusCode: 200, data: {} }),
  updateArticle: async (id: any, payload: any) => {
    mockState.updateArticleCalls.push({ id, payload });
    if (mockState.updateArticleImpl) {
      return mockState.updateArticleImpl(id, payload);
    }
    return mockState.updateArticleResult;
  },
  updateDraft: async (id: any, payload: any) => {
    mockState.updateDraftCalls.push({ id, payload });
    if (mockState.updateDraftImpl) {
      return mockState.updateDraftImpl(id, payload);
    }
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
  mockState.articleData = {
    id: 101,
    title: 'Test Article',
    content: '# Hello',
    category: 'Tech',
    tags: [],
  };
  mockState.getArticleByIdImpl = undefined;
  mockState.getMomentByIdImpl = undefined;
  mockState.createMomentImpl = undefined;
  mockState.updateArticleCalls = [];
  mockState.updateArticleResult = { statusCode: 200 };
  mockState.updateArticleImpl = undefined;
  mockState.updateModalOnFinish = undefined;
  mockState.editorProfileProps = undefined;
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
  mockState.updateDraftImpl = undefined;
  mockState.publishBeforeHook = undefined;
  mockState.publishOnFinish = undefined;
  mockState.historyBlockImpl = undefined;
  historyMock.push.mockClear();
  historyMock.replace.mockClear();
  historyMock.go.mockClear();
  storeAdminThemeConfig(DEFAULT_ADMIN_STYLE_CONFIG);

  vi.spyOn(message, 'error').mockImplementation(((content: any) => {
    mockState.messageErrorCalls.push(String(content));
    return () => {};
  }) as any);
  vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
  vi.spyOn(message, 'info').mockImplementation((() => () => {}) as any);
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

    // Switch to single-file HTML mode: shows HtmlArticleEditor (CodeMirror 6) and hides Markdown preview mode switcher.
    fireEvent.click(screen.getByText('单页 HTML'));

    const htmlCodeHost = await screen.findByTestId('html-article-code-editor');
    expect(screen.getByTestId('html-article-editor')).toBeTruthy();
    expect(screen.queryByTestId('editor-preview-mode-switch')).toBeNull();

    const sampleHtml = '<!doctype html><html><body><p>HTML App</p></body></html>';
    const cmEditor = htmlCodeHost.querySelector('.cm-editor') as HTMLElement;
    const cmView = EditorView.findFromDOM(cmEditor)!;
    act(() => {
      cmView.dispatch({
        changes: { from: 0, to: cmView.state.doc.length, insert: sampleHtml },
      });
    });
    expect(cmView.state.doc.toString()).toBe(sampleHtml);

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
    const htmlCodeHost = await screen.findByTestId('html-article-code-editor');
    const editedHtml = '<!doctype html><html><body><div>Unsaved Scheduled HTML</div></body></html>';
    const cmEditor = htmlCodeHost.querySelector('.cm-editor') as HTMLElement;
    const cmView = EditorView.findFromDOM(cmEditor)!;
    act(() => {
      cmView.dispatch({
        changes: { from: 0, to: cmView.state.doc.length, insert: editedHtml },
      });
    });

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
    const htmlCodeHost = await screen.findByTestId('html-article-code-editor');
    const cmView = EditorView.findFromDOM(htmlCodeHost.querySelector('.cm-editor') as HTMLElement)!;
    expect(cmView.state.doc.toString()).toBe('<h1>Stale Cached HTML</h1>');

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
    expect(screen.queryByTestId('html-article-code-editor')).toBeNull();
  });
});

describe('Editor draft cache, unsaved guard, hotkeys, export, and 409 conflict handling', () => {
  it('discards stale local cache when server updatedAt is newer without logging debug noise', async () => {
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const serverUpdatedAt = '2026-12-25T12:00:00.000Z';
    const staleCacheTime = new Date('2026-12-25T11:00:00.000Z').getTime();

    mockState.articleData = {
      id: 101,
      title: 'MCP Updated Article',
      content: '# Updated From MCP',
      category: 'Tech',
      tags: [],
      updatedAt: serverUpdatedAt,
    };
    window.localStorage.setItem(
      'article-101',
      JSON.stringify({
        content: '# Stale Local Draft',
        contentFormat: 'markdown',
        time: staleCacheTime,
      }),
    );

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Updated From MCP');
    });
    expect(window.localStorage.getItem('article-101')).toBeNull();
    expect(consoleLogSpy).not.toHaveBeenCalled();
  });

  it('recovers local draft when cache timestamp is genuinely newer than server updatedAt', async () => {
    const serverUpdatedAt = '2026-12-25T10:00:00.000Z';
    const newerCacheTime = new Date('2026-12-25T10:05:00.000Z').getTime();

    mockState.articleData = {
      id: 101,
      title: 'Test Article',
      content: '# Older Server Content',
      category: 'Tech',
      tags: [],
      updatedAt: serverUpdatedAt,
    };
    window.localStorage.setItem(
      'article-101',
      JSON.stringify({
        content: '# Newer Local Draft',
        contentFormat: 'markdown',
        time: newerCacheTime,
      }),
    );

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Newer Local Draft');
    });
  });

  it('preserves unsaved content with a real timestamp instead of +24h after metadata update', async () => {
    mockState.articleData = {
      id: 101,
      title: 'Original Title',
      content: '# Server Content',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Server Content');
    });

    fireEvent.change(input, { target: { value: '# Unsaved Local Edit' } });

    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    fireEvent.click(dropdownBtn);
    await waitFor(() => {
      expect(typeof mockState.updateModalOnFinish).toBe('function');
    });

    const beforeFinish = Date.now();
    mockState.articleData = {
      ...mockState.articleData,
      title: 'Updated Title',
      updatedAt: new Date(beforeFinish).toISOString(),
    };

    await act(async () => {
      mockState.updateModalOnFinish?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(window.localStorage.getItem('article-101')).toBeTruthy();
    });
    const afterFinish = Date.now();
    const cached = JSON.parse(window.localStorage.getItem('article-101')!);
    expect(cached.content).toBe('# Unsaved Local Edit');
    expect(cached.time).toBeGreaterThanOrEqual(beforeFinish);
    expect(cached.time).toBeLessThanOrEqual(afterFinish + 1000);
    expect(input.value).toBe('# Unsaved Local Edit');
  });

  it('debounces draft auto-caching while typing and flushes on beforeunload when dirty', async () => {
    mockState.articleData = {
      id: 101,
      title: 'Debounce Test',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    // Clean editor should not block beforeunload.
    const cleanUnloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnloadEvent);
    expect(cleanUnloadEvent.defaultPrevented).toBe(false);

    // Typing schedules debounced cache instead of writing synchronously on every keystroke.
    fireEvent.change(input, { target: { value: '# Typing Draft' } });
    expect(window.localStorage.getItem('article-101')).toBeNull();

    // beforeunload blocks leaving when dirty and flushes pending debounced draft synchronously.
    const dirtyUnloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyUnloadEvent);
    expect(dirtyUnloadEvent.defaultPrevented).toBe(true);
    const flushed = JSON.parse(window.localStorage.getItem('article-101')!);
    expect(flushed.content).toBe('# Typing Draft');
    expect(flushed.time).toBeLessThanOrEqual(Date.now() + 1000);

    // Debounced auto-save also persists after timeout without manual unload.
    window.localStorage.clear();
    fireEvent.change(input, { target: { value: '# Auto Cached Draft' } });
    expect(window.localStorage.getItem('article-101')).toBeNull();
    await waitFor(
      () => {
        const stored = window.localStorage.getItem('article-101');
        expect(stored).toBeTruthy();
        expect(JSON.parse(stored!).content).toBe('# Auto Cached Draft');
      },
      { timeout: 2000 },
    );
  });

  it('binds keydown listener once across edits and saves latest content on Ctrl+S', async () => {
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');

    mockState.articleData = {
      id: 101,
      title: 'Hotkey Test',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    const initialKeydownAdds = addListenerSpy.mock.calls.filter(([evt]) => evt === 'keydown').length;
    const initialKeydownRemoves = removeListenerSpy.mock.calls.filter(
      ([evt]) => evt === 'keydown',
    ).length;

    fireEvent.change(input, { target: { value: '# Keystroke 1' } });
    fireEvent.change(input, { target: { value: '# Keystroke 2' } });
    fireEvent.change(input, { target: { value: '# Keystroke 3' } });

    expect(addListenerSpy.mock.calls.filter(([evt]) => evt === 'keydown').length).toBe(
      initialKeydownAdds,
    );
    expect(removeListenerSpy.mock.calls.filter(([evt]) => evt === 'keydown').length).toBe(
      initialKeydownRemoves,
    );

    const saveKeyEvent = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    await act(async () => {
      window.dispatchEvent(saveKeyEvent);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveKeyEvent.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(mockState.updateArticleCalls).toHaveLength(1);
    });
    expect(mockState.updateArticleCalls[0]).toEqual({
      id: 101,
      payload: {
        content: '# Keystroke 3',
        contentFormat: 'markdown',
        expectedUpdatedAt: '2026-12-25T10:00:00.000Z',
      },
    });
  });

  it('guides user to force overwrite or refresh when save returns 409 version conflict', async () => {
    const initialUpdatedAt = '2026-12-25T10:00:00.000Z';
    const remoteUpdatedAt = '2026-12-25T10:30:00.000Z';

    mockState.articleData = {
      id: 101,
      title: 'Conflict Test',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: initialUpdatedAt,
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    fireEvent.change(input, { target: { value: '# Local Conflicting Edit' } });
    mockState.updateArticleResult = {
      statusCode: 409,
      message: 'Article was modified by another session',
      data: { updatedAt: remoteUpdatedAt },
    };

    // Trigger save -> 409 opens conflict resolution dialog.
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('检测到版本冲突')).toBeTruthy();
    expect(mockState.updateArticleCalls).toHaveLength(1);
    expect(mockState.updateArticleCalls[0].payload.expectedUpdatedAt).toBe(initialUpdatedAt);

    // Case 1: Force overwrite retries without expectedUpdatedAt and saves successfully.
    mockState.updateArticleResult = { statusCode: 200 };
    mockState.articleData = {
      ...mockState.articleData,
      content: '# Local Conflicting Edit',
      updatedAt: '2026-12-25T10:35:00.000Z',
    };
    fireEvent.click(screen.getByText('强制覆盖'));

    await waitFor(() => {
      expect(mockState.updateArticleCalls).toHaveLength(2);
    });
    expect(mockState.updateArticleCalls[1]).toEqual({
      id: 101,
      payload: {
        content: '# Local Conflicting Edit',
        contentFormat: 'markdown',
      },
    });

    // Case 2: Subsequent conflict resolved by refreshing server version discards local changes.
    fireEvent.change(input, { target: { value: '# Another Local Edit' } });
    mockState.updateArticleResult = {
      statusCode: 409,
      message: 'Article was modified by another session',
      data: { updatedAt: '2026-12-25T11:00:00.000Z' },
    };
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('检测到版本冲突')).toBeTruthy();

    mockState.articleData = {
      ...mockState.articleData,
      content: '# Latest Server Content',
      updatedAt: '2026-12-25T11:00:00.000Z',
    };
    fireEvent.click(screen.getByText('刷新服务端版本'));

    await waitFor(() => {
      expect(input.value).toBe('# Latest Server Content');
    });
    expect(window.localStorage.getItem('article-101')).toBeNull();
  });

  it('revokes generated ObjectURLs when exporting Markdown or HTML files', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLSpy = vi.fn(() => 'blob:mock-export-url');
    const revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLSpy,
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      mockState.articleData = {
        id: 101,
        title: 'Export Article',
        content: '# Exportable',
        category: 'Tech',
        tags: [],
      };

      render(<EditorPage />);
      await screen.findByTestId('mock-markdown-editor');

      // Markdown export revokes ObjectURL.
      const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
      fireEvent.click(dropdownBtn);
      fireEvent.click(await screen.findByText('导出文章'));
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-export-url');

      // HTML export also revokes ObjectURL.
      fireEvent.click(screen.getByText('单页 HTML'));
      await screen.findByTestId('html-article-code-editor');
      fireEvent.click(dropdownBtn);
      fireEvent.click(await screen.findByText('导出文章'));
      expect(createObjectURLSpy).toHaveBeenCalledTimes(2);
      expect(revokeObjectURLSpy).toHaveBeenCalledTimes(2);
      expect(anchorClickSpy).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
    }
  });

  it('sends expectedUpdatedAt and shows conflict dialog for draft saves returning 409', async () => {
    mockState.search = '?type=draft&id=202';
    mockState.draftData = {
      id: 202,
      title: 'Conflict Draft',
      content: '# Draft Initial',
      category: 'Tech',
      tags: [],
      contentFormat: 'markdown',
      updatedAt: '2026-12-25T09:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Draft Initial');
    });

    fireEvent.change(input, { target: { value: '# Draft Local Edit' } });
    mockState.updateDraftResult = {
      statusCode: 409,
      message: 'Draft was modified by another session',
      data: { updatedAt: '2026-12-25T09:15:00.000Z' },
    };

    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('检测到版本冲突')).toBeTruthy();
    expect(mockState.updateDraftCalls).toHaveLength(1);
    expect(mockState.updateDraftCalls[0]).toEqual({
      id: 202,
      payload: {
        content: '# Draft Local Edit',
        contentFormat: 'markdown',
        expectedUpdatedAt: '2026-12-25T09:00:00.000Z',
      },
    });
  });

  it('ignores stale fetchData responses when switching articles quickly', async () => {
    const first = createDeferred<any>();
    const second = createDeferred<any>();
    mockState.getArticleByIdImpl = (id: any) =>
      String(id) === '101' ? first.promise : second.promise;

    const { rerender } = render(<EditorPage />);
    mockState.search = '?type=article&id=102';
    rerender(<EditorPage />);

    await act(async () => {
      second.resolve({
        statusCode: 200,
        data: { id: 102, title: 'Newer Article', content: '# Newer Content', tags: [] },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    expect(input.value).toBe('# Newer Content');

    await act(async () => {
      first.resolve({
        statusCode: 200,
        data: { id: 101, title: 'Stale Article', content: '# Stale Content', tags: [] },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(input.value).toBe('# Newer Content');
  });

  it('blocks duplicate saves while in flight and keeps newer edits typed during save', async () => {
    const saveDeferred = createDeferred<any>();
    mockState.articleData = {
      id: 101,
      title: 'Race Article',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    mockState.updateArticleImpl = () => saveDeferred.promise;

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    fireEvent.change(input, { target: { value: '# Submitted Version' } });

    // Rapid double Ctrl+S must send only one request.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(mockState.updateArticleCalls).toHaveLength(1);
    const saveButton = screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    // User continues typing while the first save is still pending.
    fireEvent.change(input, { target: { value: '# Submitted Version + New Draft' } });

    mockState.articleData = {
      ...mockState.articleData,
      content: '# Submitted Version',
      updatedAt: '2026-12-25T10:01:00.000Z',
    };
    await act(async () => {
      saveDeferred.resolve({ statusCode: 200, data: mockState.articleData });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(saveButton.disabled).toBe(false);
    });
    expect(input.value).toBe('# Submitted Version + New Draft');
    const cached = JSON.parse(window.localStorage.getItem('article-101')!);
    expect(cached.content).toBe('# Submitted Version + New Draft');
  });

  it('exports the latest unsaved editor Markdown content instead of stale currObj content', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    let capturedBlob: Blob | undefined;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlob = blob;
        return 'blob:mock-md';
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      mockState.articleData = {
        id: 101,
        title: 'Unsaved Export',
        content: '# Old Server Content',
        category: 'Tech',
        tags: [],
      };

      render(<EditorPage />);
      const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
      await waitFor(() => {
        expect(input.value).toBe('# Old Server Content');
      });

      fireEvent.change(input, { target: { value: '# Fresh Unsaved Body' } });

      const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
      fireEvent.click(dropdownBtn);
      fireEvent.click(await screen.findByText('导出文章'));

      expect(capturedBlob).toBeDefined();
      const exportedText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(capturedBlob!);
      });
      expect(exportedText).toContain('# Fresh Unsaved Body');
      expect(exportedText).not.toContain('# Old Server Content');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
    }
  });

  it('preserves edits typed during post-save refresh and skips afterSave goBack', async () => {
    window.localStorage.setItem(
      'editorConfig',
      JSON.stringify({ afterSave: 'goBack', useLocalCache: 'open', sourceHover: 'open' }),
    );
    const refreshDeferred = createDeferred<any>();
    let fetchCount = 0;
    mockState.articleData = {
      id: 101,
      title: 'Post-Save Refresh Race',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };
    mockState.getArticleByIdImpl = () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return Promise.resolve({ statusCode: 200, data: mockState.articleData });
      }
      return refreshDeferred.promise;
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    fireEvent.change(input, { target: { value: '# Submitted V1' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(fetchCount).toBe(2);
    });

    // User types new edits while the follow-up getArticleById refresh is still pending.
    fireEvent.change(input, { target: { value: '# Submitted V1 + Typed During Refresh' } });

    await act(async () => {
      refreshDeferred.resolve({
        statusCode: 200,
        data: {
          ...mockState.articleData,
          content: '# Submitted V1',
          updatedAt: '2026-12-25T10:02:00.000Z',
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect((screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement).disabled).toBe(
        false,
      );
    });
    expect(input.value).toBe('# Submitted V1 + Typed During Refresh');
    expect(JSON.parse(window.localStorage.getItem('article-101')!).content).toBe(
      '# Submitted V1 + Typed During Refresh',
    );
    expect(historyMock.go).not.toHaveBeenCalled();
  });

  it('ignores stale 200 and 409 save completions after switching to another article', async () => {
    window.localStorage.setItem(
      'editorConfig',
      JSON.stringify({ afterSave: 'goBack', useLocalCache: 'open', sourceHover: 'open' }),
    );
    const save101Deferred = createDeferred<any>();
    const stale200Deferred = createDeferred<any>();
    mockState.getArticleByIdImpl = async (id: any) => ({
      statusCode: 200,
      data: {
        id: Number(id),
        title: `Article ${id}`,
        content: `# Content ${id}`,
        category: 'Tech',
        tags: [],
        updatedAt: `2026-12-25T10:0${id === '101' ? '0' : '5'}:00.000Z`,
      },
    });
    mockState.updateArticleImpl = (id: any) =>
      String(id) === '101' ? save101Deferred.promise : stale200Deferred.promise;

    const { rerender } = render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Content 101');
    });

    fireEvent.change(input, { target: { value: '# Dirty 101' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(mockState.updateArticleCalls).toHaveLength(1);

    // Switch to article 102 while article 101 save is still pending.
    mockState.search = '?type=article&id=102';
    rerender(<EditorPage />);
    await waitFor(() => {
      expect(input.value).toBe('# Content 102');
    });

    // Save button must be unlocked for article 102 immediately.
    const saveButton = screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);

    // Stale 409 from article 101 must not open a conflict dialog on article 102.
    await act(async () => {
      save101Deferred.resolve({
        statusCode: 409,
        message: 'Stale conflict',
        data: { updatedAt: '2026-12-25T10:10:00.000Z' },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText('检测到版本冲突')).toBeNull();
    expect(input.value).toBe('# Content 102');
    expect(historyMock.go).not.toHaveBeenCalled();

    // Repeat with stale 200 completion while switching away from a pending save.
    fireEvent.change(input, { target: { value: '# Dirty 102' } });
    fireEvent.click(saveButton);
    expect(mockState.updateArticleCalls).toHaveLength(2);

    mockState.search = '?type=article&id=103';
    rerender(<EditorPage />);
    await waitFor(() => {
      expect(input.value).toBe('# Content 103');
    });
    window.localStorage.setItem(
      'article-103',
      JSON.stringify({ content: '# Keep 103 Draft', contentFormat: 'markdown', time: Date.now() }),
    );
    const fetchesBeforeStaleResolve = mockState.getArticleByIdImpl;
    const staleRefreshSpy = vi.fn(fetchesBeforeStaleResolve);
    mockState.getArticleByIdImpl = staleRefreshSpy;

    await act(async () => {
      stale200Deferred.resolve({ statusCode: 200, data: { id: 102 } });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(staleRefreshSpy).not.toHaveBeenCalled();
    expect(input.value).toBe('# Content 103');
    expect(JSON.parse(window.localStorage.getItem('article-103')!).content).toBe(
      '# Keep 103 Draft',
    );
    expect(historyMock.go).not.toHaveBeenCalled();
  });

  it('does not refetch or overwrite unsaved edits when toggling useLocalCache', async () => {
    const fetchSpy = vi.fn(async () => ({
      statusCode: 200,
      data: {
        id: 101,
        title: 'Toggle Cache Article',
        content: '# Server Original',
        category: 'Tech',
        tags: [],
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
    }));
    mockState.getArticleByIdImpl = fetchSpy;

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Server Original');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: '# Unsaved Edit Before Toggle' } });

    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    fireEvent.click(dropdownBtn);
    await waitFor(() => {
      expect(mockState.editorProfileProps).toBeDefined();
    });

    await act(async () => {
      mockState.editorProfileProps!.setValue({
        ...mockState.editorProfileProps!.value,
        useLocalCache: 'close',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('# Unsaved Edit Before Toggle');

    await act(async () => {
      mockState.editorProfileProps!.setValue({
        ...mockState.editorProfileProps!.value,
        useLocalCache: 'open',
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('# Unsaved Edit Before Toggle');
  });

  it('preserves mid-flight edits across createMoment redirect from moment-0 to moment-<id>', async () => {
    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    const createDeferredMoment = createDeferred<any>();
    mockState.search = '?type=moment';
    mockState.createMomentImpl = () => createDeferredMoment.promise;
    mockState.getMomentByIdImpl = async (id: any) => ({
      statusCode: 200,
      data: {
        id: Number(id),
        content: 'Initial Moment Body',
        updatedAt: '2026-12-25T10:00:00.000Z',
      },
    });

    const { rerender } = render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;

    fireEvent.change(input, { target: { value: 'Initial Moment Body' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Start createMoment and type additional edits while the request is in flight.
    act(() => {
      void confirmSpy.mock.calls[0][0].onOk?.();
    });
    fireEvent.change(input, { target: { value: 'Initial Moment Body + Mid-flight Edit' } });

    await act(async () => {
      createDeferredMoment.resolve({
        statusCode: 200,
        data: {
          id: 42,
          content: 'Initial Moment Body',
          updatedAt: '2026-12-25T10:00:00.000Z',
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(historyMock.replace).toHaveBeenCalledWith('/editor?type=moment&id=42');
    });
    expect(window.localStorage.getItem('moment-0')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('moment-42')!).content).toBe(
      'Initial Moment Body + Mid-flight Edit',
    );

    // Trailing edits before the route commits must be preserved without resurrecting an orphaned moment-0 entry.
    fireEvent.change(input, { target: { value: 'Initial Moment Body + Trailing Edit' } });
    mockState.search = '?type=moment&id=42';
    rerender(<EditorPage />);

    await waitFor(() => {
      expect(input.value).toBe('Initial Moment Body + Trailing Edit');
    });
    expect(window.localStorage.getItem('moment-0')).toBeNull();
  });

  it('keeps the unsaved guard armed and re-arms bypass after a no-op navigation while still dirty', async () => {
    const { renderHook } = await import('@testing-library/react');
    const { useUnsavedGuard } = await import('./useUnsavedGuard');
    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    const unblockSpy = vi.fn();
    let capturedBlocker: ((tx: { retry: () => void }) => void) | null = null;
    mockState.historyBlockImpl = (blocker) => {
      capturedBlocker = blocker;
      return unblockSpy;
    };

    vi.useFakeTimers();
    try {
      const { result, unmount } = renderHook(
        ({ isDirty, guardKey }) => useUnsavedGuard({ isDirty, guardKey }),
        { initialProps: { isDirty: true, guardKey: 'moment-0' } },
      );
      expect(typeof capturedBlocker).toBe('function');

      // Calling allowNavigation for a no-op navigation must not destroy the blocker.
      act(() => {
        result.current.allowNavigation();
      });
      expect(unblockSpy).not.toHaveBeenCalled();

      // If no navigation fires within 1000ms while still dirty, the guard must re-arm.
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      const blockedRetry = vi.fn();
      act(() => {
        capturedBlocker?.({ retry: blockedRetry });
      });
      expect(blockedRetry).not.toHaveBeenCalled();
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy.mock.calls[0][0].title).toBe('有未保存的修改');

      // A single transition within 1000ms of allowNavigation bypasses without prompting.
      act(() => {
        result.current.allowNavigation();
      });
      const allowedRetry = vi.fn();
      act(() => {
        capturedBlocker?.({ retry: allowedRetry });
      });
      expect(allowedRetry).toHaveBeenCalledTimes(1);
      expect(unblockSpy).toHaveBeenCalledTimes(1);

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves unsaved edits when PublishDraftModal schedules a draft', async () => {
    mockState.search = '?type=draft&id=202';
    mockState.draftData = {
      id: 202,
      title: 'Schedule Draft',
      content: '# Server Draft',
      category: 'Tech',
      tags: [],
      contentFormat: 'markdown',
      updatedAt: '2026-12-25T09:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Server Draft');
    });

    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    fireEvent.click(dropdownBtn);
    await waitFor(() => {
      expect(typeof mockState.publishOnFinish).toBe('function');
    });

    fireEvent.change(input, { target: { value: '# Server Draft + Unsaved Schedule Edit' } });
    window.localStorage.removeItem('draft-202');

    await act(async () => {
      mockState.publishOnFinish!({ mode: 'schedule' });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('draft-202') || 'null')?.content).toBe(
        '# Server Draft + Unsaved Schedule Edit',
      );
    });
    expect(input.value).toBe('# Server Draft + Unsaved Schedule Edit');
  });

  it('updates currObj.updatedAt and preserves mid-flight edits in PublishDraftModal onBeforePublish', async () => {
    const firstSaveDeferred = createDeferred<any>();
    mockState.search = '?type=draft&id=202';
    mockState.draftData = {
      id: 202,
      title: 'Publish Race Draft',
      content: '# Draft Initial',
      category: 'Tech',
      tags: [],
      contentFormat: 'markdown',
      updatedAt: '2026-12-25T09:00:00.000Z',
    };
    mockState.updateDraftImpl = (_id, _payload) => firstSaveDeferred.promise;

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Draft Initial');
    });

    const dropdownBtn = document.querySelector('.ant-dropdown-trigger') as HTMLElement;
    fireEvent.click(dropdownBtn);
    await waitFor(() => {
      expect(typeof mockState.publishBeforeHook).toBe('function');
    });

    fireEvent.change(input, { target: { value: '# Draft Submitted V1' } });
    let pendingPublishPromise!: Promise<boolean | void>;
    act(() => {
      pendingPublishPromise = mockState.publishBeforeHook!();
    });
    // Concurrent onBeforePublish call is blocked by isSavingRef.
    await expect(mockState.publishBeforeHook!()).resolves.toBe(false);
    expect(mockState.updateDraftCalls).toHaveLength(1);

    // User types more edits while updateDraft is in flight.
    fireEvent.change(input, { target: { value: '# Draft Submitted V1 + Mid-flight' } });

    await act(async () => {
      firstSaveDeferred.resolve({
        statusCode: 200,
        data: {
          id: 202,
          content: '# Draft Submitted V1',
          contentFormat: 'markdown',
          updatedAt: '2026-12-25T09:05:00.000Z',
        },
      });
      await expect(pendingPublishPromise).resolves.toBe(true);
    });

    // Mid-flight edits stay cached instead of being wiped by clearDraftCache().
    expect(JSON.parse(window.localStorage.getItem('draft-202')!).content).toBe(
      '# Draft Submitted V1 + Mid-flight',
    );

    // Subsequent save sends the updated expectedUpdatedAt returned by onBeforePublish.
    mockState.updateDraftImpl = async () => ({
      statusCode: 200,
      data: {
        id: 202,
        content: '# Draft Submitted V1 + Mid-flight',
        contentFormat: 'markdown',
        updatedAt: '2026-12-25T09:06:00.000Z',
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Save/ }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(mockState.updateDraftCalls).toHaveLength(2);
    });
    expect(mockState.updateDraftCalls[1].payload.expectedUpdatedAt).toBe(
      '2026-12-25T09:05:00.000Z',
    );
  });

  it('ignores Ctrl+Shift+S and repeated keydown events in useEditorHotkeys', async () => {
    mockState.articleData = {
      id: 101,
      title: 'Hotkey Guard Test',
      content: '# Initial',
      category: 'Tech',
      tags: [],
      updatedAt: '2026-12-25T10:00:00.000Z',
    };

    render(<EditorPage />);
    const input = (await screen.findByTestId('mock-markdown-input')) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(input.value).toBe('# Initial');
    });

    const shiftSave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
      bubbles: true,
    });
    const repeatSave = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      repeat: true,
      cancelable: true,
      bubbles: true,
    });

    await act(async () => {
      window.dispatchEvent(shiftSave);
      window.dispatchEvent(repeatSave);
      await Promise.resolve();
    });

    expect(shiftSave.defaultPrevented).toBe(false);
    expect(repeatSave.defaultPrevented).toBe(false);
    expect(mockState.updateArticleCalls).toHaveLength(0);
  });
});
