import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type React from 'react';

type LocationListener = (payload: { location: { search: string } }) => void;

interface MockMindInstance {
  el: HTMLElement;
  container: HTMLElement;
  nodes: HTMLElement;
  direction: number;
  compact: boolean;
  scaleVal: number;
  theme: any;
  meta: any;
  nodeData: any;
  arrows: any[];
  summaries: any[];
  currentSummary: any;
  historyStack: {
    canUndo: boolean;
    canRedo: boolean;
    subscribe: (fn: () => void) => () => void;
  };
  bus: {
    addListener: (type: string, handler: (...args: any[]) => void) => void;
    removeListener: (type: string, handler: (...args: any[]) => void) => void;
    fire: (type: string, payload?: any) => void;
  };
  init: (data: any) => Promise<Error | undefined>;
  destroy: () => void;
  getData: () => any;
  refresh: (data: any) => void;
  changeTheme: (nextTheme: any, shouldRefresh?: boolean) => void;
  renderSummary: () => void;
  selectSummary: (el: any) => void;
  toCenter: () => void;
  scaleFit: () => void;
  scale: (val: number) => void;
  clearHistory: () => void;
  undo: () => void;
  redo: () => void;
  initLeft: () => void;
  initRight: () => void;
  initSide: () => void;
  initDown: () => void;
}

const mockState = {
  currentSearch: '?id=map-1',
  listeners: new Set<LocationListener>(),
  instances: [] as MockMindInstance[],
  nextInitShouldReject: false,
  getMindMapById: async (_id: string): Promise<any> => ({ data: {} }),
  updateMindMap: async (_id: string, _payload: any): Promise<any> => ({ statusCode: 200 }),
  messageError: (_msg: string) => {},
  messageSuccess: (_msg: string) => {},
  messageInfo: (_msg: string) => {},
};

const apiCalls = {
  getMindMapById: [] as Array<[string]>,
  updateMindMap: [] as Array<[string, any]>,
  messageError: [] as string[],
  messageSuccess: [] as string[],
  messageInfo: [] as string[],
};

vi.mock('@umijs/max', () => {
  const historyObj = {
    get location() {
      return { search: mockState.currentSearch };
    },
    push(target: string) {
      const idx = target.indexOf('?');
      mockState.currentSearch = idx >= 0 ? target.slice(idx) : '';
      Array.from(mockState.listeners).forEach((listener) => {
        listener({ location: { search: mockState.currentSearch } });
      });
    },
    listen(cb: LocationListener) {
      mockState.listeners.add(cb);
      return () => {
        mockState.listeners.delete(cb);
      };
    },
  };
  return {
    __esModule: true,
    history: historyObj,
    default: { history: historyObj },
  };
});

vi.mock('@/services/van-blog/api', () => ({
  getMindMapById: (id: string) => {
    apiCalls.getMindMapById.push([id]);
    return mockState.getMindMapById(id);
  },
  updateMindMap: (id: string, payload: any) => {
    apiCalls.updateMindMap.push([id, payload]);
    return mockState.updateMindMap(id, payload);
  },
}));

vi.mock('@/services/van-blog/useAdminResponsive', () => ({
  default: () => ({ mobile: false }),
}));

vi.mock('@ant-design/pro-layout', () => ({
  PageContainer: ({ title, extra, children, className }: any) => (
    <div className={className}>
      <div data-testid="page-header-title">{title}</div>
      <div data-testid="page-header-extra">{extra}</div>
      <div>{children}</div>
    </div>
  ),
}));

vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd');
  return {
    ...actual,
    message: {
      error: (msg: string) => {
        apiCalls.messageError.push(String(msg));
        mockState.messageError(String(msg));
      },
      success: (msg: string) => {
        apiCalls.messageSuccess.push(String(msg));
        mockState.messageSuccess(String(msg));
      },
      info: (msg: string) => {
        apiCalls.messageInfo.push(String(msg));
        mockState.messageInfo(String(msg));
      },
    },
  };
});

vi.mock('mind-elixir/style.css', () => ({}));
vi.mock('mind-elixir/i18n', () => ({
  zh_CN: {},
}));

vi.mock('mind-elixir', () => {
  class MockMindElixir implements MockMindInstance {
    static LEFT = 0;
    static RIGHT = 1;
    static SIDE = 2;
    static DOWN = 3;
    static THEME = { name: 'Latte', type: 'light', palette: ['#111'], cssVar: { '--color': '#334155' } };
    static DARK_THEME = { name: 'Dark', type: 'dark', palette: ['#eee'], cssVar: { '--color': '#cbd5e1' } };
    static new = (topic: string) => ({
      nodeData: { id: 'generated-root', topic, children: [] },
    });

    el: HTMLElement;
    container: HTMLElement;
    nodes: HTMLElement;
    direction: number;
    compact = false;
    scaleVal = 1;
    theme: any;
    meta: any;
    nodeData: any = { id: 'root', topic: 'Root', children: [] };
    arrows: any[] = [];
    summaries: any[] = [];
    currentSummary: any = null;
    changeThemeCalls: Array<{ theme: any; shouldRefresh?: boolean }> = [];
    renderSummaryCount = 0;
    busHandlers = new Map<string, Set<(...args: any[]) => void>>();
    historyListeners = new Set<() => void>();
    historyStack = {
      canUndo: false,
      canRedo: false,
      subscribe: (fn: () => void) => {
        this.historyListeners.add(fn);
        return () => this.historyListeners.delete(fn);
      },
    };
    bus = {
      addListener: (type: string, handler: (...args: any[]) => void) => {
        if (!this.busHandlers.has(type)) {
          this.busHandlers.set(type, new Set());
        }
        this.busHandlers.get(type)!.add(handler);
      },
      removeListener: (type: string, handler: (...args: any[]) => void) => {
        this.busHandlers.get(type)?.delete(handler);
      },
      fire: (type: string, payload?: any) => {
        const handlers = this.busHandlers.get(type);
        if (!handlers) return;
        Array.from(handlers).forEach((fn) => fn(payload));
      },
    };

    constructor(options: any) {
      this.el = options.el;
      this.direction = options.direction ?? 2;
      this.theme = options.theme;
      this.container = document.createElement('div');
      this.container.className = 'map-container';
      this.nodes = document.createElement('div');
      this.container.appendChild(this.nodes);
      mockState.instances.push(this);
    }

    async init(data: any): Promise<Error | undefined> {
      if (mockState.nextInitShouldReject) {
        mockState.nextInitShouldReject = false;
        throw new Error('simulated init rejection');
      }
      this.nodeData = JSON.parse(JSON.stringify(data.nodeData));
      this.direction = data.direction ?? 2;
      this.compact = Boolean(data.compact);
      this.meta = data.meta;
      this.arrows = data.arrows || [];
      this.summaries = data.summaries || [];
      this.el.appendChild(this.container);
      return undefined;
    }

    destroy() {
      this.el.innerHTML = '';
    }

    getData() {
      return {
        nodeData: JSON.parse(JSON.stringify(this.nodeData)),
        direction: this.direction,
        ...(this.arrows.length ? { arrows: this.arrows } : {}),
        ...(this.summaries.length ? { summaries: this.summaries } : {}),
        ...(this.compact ? { compact: true } : {}),
        ...(this.meta ? { meta: this.meta } : {}),
      };
    }

    refresh(data: any) {
      if (data?.nodeData) {
        this.nodeData = JSON.parse(JSON.stringify(data.nodeData));
        this.arrows = data.arrows || [];
        this.summaries = data.summaries || [];
      }
    }

    changeTheme(nextTheme: any, shouldRefresh?: boolean) {
      this.theme = nextTheme;
      this.changeThemeCalls.push({ theme: nextTheme, shouldRefresh });
    }
    renderSummary() {
      this.renderSummaryCount += 1;
    }
    selectSummary() {}
    toCenter() {}
    scaleFit() {}
    scale(val: number) {
      this.scaleVal = val;
    }
    clearHistory() {}
    undo() {}
    redo() {}
    initLeft() {
      this.direction = 0;
    }
    initRight() {
      this.direction = 1;
    }
    initSide() {
      this.direction = 2;
    }
    initDown() {
      this.direction = 3;
    }
  }

  return {
    __esModule: true,
    default: MockMindElixir,
    LEFT: 0,
    RIGHT: 1,
    SIDE: 2,
    DOWN: 3,
    THEME: MockMindElixir.THEME,
    DARK_THEME: MockMindElixir.DARK_THEME,
  };
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let MindMapEditor: React.ComponentType;

beforeAll(async () => {
  MindMapEditor = (await import('./editor')).default;
}, 60000);

describe('MindMapEditor behavior', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
    mockState.currentSearch = '?id=map-1';
    mockState.listeners.clear();
    mockState.instances.length = 0;
    mockState.nextInitShouldReject = false;
    mockState.getMindMapById = async () => ({ data: {} });
    mockState.updateMindMap = async () => ({ statusCode: 200 });
    apiCalls.getMindMapById.length = 0;
    apiCalls.updateMindMap.length = 0;
    apiCalls.messageError.length = 0;
    apiCalls.messageSuccess.length = 0;
    apiCalls.messageInfo.length = 0;
  });

  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove('dark');
    document.body.classList.remove('dark');
  });

  it('captures Ctrl+S when #input-box stops propagation and ignores Ctrl+S while edit modal is open', async () => {
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Editor Test',
        description: 'Desc',
        content: JSON.stringify({
          nodeData: { id: 'root-1', topic: 'Old Topic', children: [] },
          direction: 2,
        }),
      },
    });

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('已保存')).toBeTruthy();
    });

    const mind = mockState.instances[0];
    const inputBox = document.createElement('div');
    inputBox.id = 'input-box';
    inputBox.tabIndex = 0;
    inputBox.textContent = 'Committed Via Blur';
    inputBox.addEventListener('keydown', (event) => {
      event.stopPropagation();
    });
    inputBox.addEventListener('blur', () => {
      mind.nodeData.topic = 'Committed Via Blur';
      inputBox.remove();
    });
    mind.el.appendChild(inputBox);
    inputBox.focus();

    await act(async () => {
      fireEvent.keyDown(inputBox, { key: 's', ctrlKey: true, bubbles: true });
    });

    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });
    expect(JSON.parse(apiCalls.updateMindMap[0][1].content).nodeData.topic).toBe('Committed Via Blur');

    // Open metadata edit modal and ensure Ctrl+S does not fire canvas save while modal is open.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '编辑信息' }));
    });
    await waitFor(() => {
      expect(screen.getByText('编辑思维导图信息')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 's', ctrlKey: true, bubbles: true });
    });
    expect(apiCalls.updateMindMap).toHaveLength(1);
  });

  it('keeps unsaved status when canvas changes while save or info-update request is in flight', async () => {
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Race Test',
        description: 'Desc',
        content: JSON.stringify({
          nodeData: { id: 'root-1', topic: 'Initial', children: [] },
          direction: 2,
        }),
      },
    });

    const saveDeferred = createDeferred<any>();
    mockState.updateMindMap = () => saveDeferred.promise;

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('已保存')).toBeTruthy();
    });

    const mind = mockState.instances[0];
    act(() => {
      mind.nodeData.topic = 'Saved Snapshot';
      mind.bus.fire('operation', { name: 'finishEdit', target: mind.nodeData });
    });
    expect(screen.getByText('未保存')).toBeTruthy();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });

    // Edit canvas during save flight.
    act(() => {
      mind.nodeData.topic = 'Newer Unsaved Edit';
      mind.bus.fire('operation', { name: 'finishEdit', target: mind.nodeData });
    });

    await act(async () => {
      saveDeferred.resolve({ statusCode: 200 });
      await saveDeferred.promise;
    });

    expect(screen.getByText('未保存')).toBeTruthy();

    // Repeat with metadata modal save in flight.
    const infoDeferred = createDeferred<any>();
    mockState.updateMindMap = () => infoDeferred.promise;

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '编辑信息' }));
    });
    await waitFor(() => {
      expect(screen.getByText('编辑思维导图信息')).toBeTruthy();
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^确\s*定$|^确定$/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(2);
    });

    act(() => {
      mind.nodeData.topic = 'Edit During Info Save';
      mind.bus.fire('operation', { name: 'finishEdit', target: mind.nodeData });
    });

    await act(async () => {
      infoDeferred.resolve({ statusCode: 200 });
      await infoDeferred.promise;
    });

    expect(screen.getByText('未保存')).toBeTruthy();
  });

  it('ignores stale save responses after navigating to another mind map record', async () => {
    mockState.getMindMapById = async (id: string) => ({
      data: {
        _id: id,
        title: `Map ${id}`,
        description: '',
        content: JSON.stringify({
          nodeData: { id: `root-${id}`, topic: `Root ${id}`, children: [] },
          direction: 2,
        }),
      },
    });
    const saveDeferred = createDeferred<any>();
    mockState.updateMindMap = () => saveDeferred.promise;

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('Map map-1')).toBeTruthy();
    });

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
      expect(apiCalls.updateMindMap[0][0]).toBe('map-1');
    });

    act(() => {
      const idx = '/mindmap/editor?id=map-2'.indexOf('?');
      mockState.currentSearch = '/mindmap/editor?id=map-2'.slice(idx);
      Array.from(mockState.listeners).forEach((listener) =>
        listener({ location: { search: mockState.currentSearch } }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Map map-2')).toBeTruthy();
      expect(mockState.instances).toHaveLength(2);
    });

    const mind2 = mockState.instances[1];
    act(() => {
      mind2.nodeData.topic = 'Map 2 Dirty';
      mind2.bus.fire('operation', { name: 'finishEdit', target: mind2.nodeData });
    });
    expect(screen.getByText('未保存')).toBeTruthy();

    await act(async () => {
      saveDeferred.resolve({ statusCode: 200 });
      await saveDeferred.promise;
    });

    expect(screen.getByText('Map map-2')).toBeTruthy();
    expect(screen.getByText('未保存')).toBeTruthy();
  });

  it('syncs direction and compact mode on JSON import and rejects invalid JSON without breaking active canvas', async () => {
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Import Test',
        description: '',
        content: JSON.stringify({
          nodeData: { id: 'root-1', topic: 'Original Safe Root', children: [] },
          direction: 2,
        }),
      },
    });

    const { container } = render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
    });
    const mind = mockState.instances[0];
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const invalidFile = {
      text: async () => JSON.stringify({ nodeData: { id: 'bad', topic: 'Bad' }, arrows: [null] }),
    };
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { configurable: true, value: [invalidFile] });
      fireEvent.change(fileInput);
    });
    await waitFor(() => {
      expect(apiCalls.messageError.length).toBeGreaterThan(0);
    });
    expect(mind.getData().nodeData.topic).toBe('Original Safe Root');

    const validDownFile = {
      text: async () =>
        JSON.stringify({
          nodeData: { id: 'imp', topic: 'Imported Down Compact', children: [] },
          direction: 3,
          compact: true,
        }),
    };
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { configurable: true, value: [validDownFile] });
      fireEvent.change(fileInput);
    });

    await waitFor(() => {
      expect(mind.direction).toBe(3);
      expect(mind.compact).toBe(true);
    });

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });
    const saved = JSON.parse(apiCalls.updateMindMap[0][1].content);
    expect(saved.direction).toBe(3);
    expect(saved.compact).toBe(true);
  });

  it('updates theme and re-renders summaries when dark mode toggles', async () => {
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Summary Theme Test',
        description: '',
        content: JSON.stringify({
          nodeData: {
            id: 'root-1',
            topic: 'Root',
            children: [{ id: 'c1', topic: 'Child', children: [] }],
          },
          summaries: [{ id: 's-1', parent: 'root-1', start: 0, end: 0, label: 'Summary' }],
          direction: 2,
        }),
      },
    });

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('已保存')).toBeTruthy();
    });

    const mind = mockState.instances[0] as any;
    expect(mind.renderSummaryCount).toBe(0);

    await act(async () => {
      document.documentElement.classList.add('dark');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mind.changeThemeCalls.length).toBeGreaterThanOrEqual(1);
      expect(mind.renderSummaryCount).toBeGreaterThanOrEqual(1);
    });
    const lastThemeCall = mind.changeThemeCalls[mind.changeThemeCalls.length - 1];
    expect(lastThemeCall.theme.type).toBe('dark');
    expect(lastThemeCall.shouldRefresh).toBe(false);
  });

  it('surfaces an explicit error toast when mind.init rejects', async () => {
    mockState.nextInitShouldReject = true;
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Reject Test',
        description: '',
        content: JSON.stringify({
          nodeData: { id: 'root-1', topic: 'Valid Data', children: [] },
          direction: 2,
        }),
      },
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(apiCalls.messageError).toContain('初始化思维导图画布失败');
    });
    consoleErrorSpy.mockRestore();
  });

  it('serializes overlapping save and metadata update requests, releases save lock, and keeps subsequent Ctrl+S working', async () => {
    let persistedRecord = {
      _id: 'map-1',
      title: 'Original Title',
      description: 'Old Desc',
      content: JSON.stringify({
        nodeData: { id: 'root-1', topic: 'Original Node', children: [] },
        direction: 2,
      }),
    };
    mockState.getMindMapById = async () => ({ data: { ...persistedRecord } });

    const deferreds: Array<ReturnType<typeof createDeferred<any>>> = [];
    mockState.updateMindMap = (_id: string, payload: any) => {
      const deferred = createDeferred<any>();
      deferreds.push(deferred);
      const originalResolve = deferred.resolve;
      deferred.resolve = (val: any) => {
        persistedRecord = {
          ...persistedRecord,
          title: payload.title,
          description: payload.description,
          content: payload.content,
        };
        originalResolve(val);
      };
      return deferred.promise;
    };

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('已保存')).toBeTruthy();
    });

    // Start ordinary save while server response stays pending.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });

    // While first save is pending, open Edit Info modal, change title, and submit.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '编辑信息' }));
    });
    await waitFor(() => {
      expect(screen.getByText('编辑思维导图信息')).toBeTruthy();
    });

    const titleInput = screen.getByPlaceholderText('请输入思维导图标题');
    act(() => {
      fireEvent.change(titleInput, { target: { value: 'Updated Modal Title' } });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^确\s*定$|^确定$/ }));
    });

    // Queuing prevents overlapping concurrent PUT requests while request 1 is in flight.
    await Promise.resolve();
    expect(apiCalls.updateMindMap).toHaveLength(1);

    // Resolve first save; second serialized request should now fire with the new title.
    await act(async () => {
      deferreds[0].resolve({ statusCode: 200 });
      await deferreds[0].promise;
    });

    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(2);
    });
    expect(apiCalls.updateMindMap[1][1].title).toBe('Updated Modal Title');

    await act(async () => {
      deferreds[1].resolve({ statusCode: 200 });
      await deferreds[1].promise;
    });

    await waitFor(() => {
      expect(screen.getByText('Updated Modal Title')).toBeTruthy();
    });
    expect(persistedRecord.title).toBe('Updated Modal Title');

    // Verify save lock was released and subsequent Ctrl+S sends a third save with the latest state.
    await act(async () => {
      fireEvent.keyDown(window, { key: 's', ctrlKey: true, bubbles: true });
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(3);
    });
    expect(apiCalls.updateMindMap[2][1].title).toBe('Updated Modal Title');

    await act(async () => {
      deferreds[2].resolve({ statusCode: 200 });
      await deferreds[2].promise;
    });
    expect(persistedRecord.title).toBe('Updated Modal Title');
  });

  it('recomputes unsaved status when an earlier write succeeds during undo and a queued update subsequently fails', async () => {
    mockState.getMindMapById = async () => ({
      data: {
        _id: 'map-1',
        title: 'Baseline Title',
        description: '',
        content: JSON.stringify({
          nodeData: { id: 'root-1', topic: 'Content A', children: [] },
          direction: 2,
        }),
      },
    });

    const saveDeferred = createDeferred<any>();
    const infoDeferred = createDeferred<any>();
    let callIdx = 0;
    mockState.updateMindMap = () => {
      callIdx += 1;
      return callIdx === 1 ? saveDeferred.promise : infoDeferred.promise;
    };

    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('已保存')).toBeTruthy();
    });

    const mind = mockState.instances[0];
    act(() => {
      mind.nodeData.topic = 'Content B';
      mind.bus.fire('operation', { name: 'finishEdit', target: mind.nodeData });
    });
    expect(screen.getByText('未保存')).toBeTruthy();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });

    // While saving Content B is pending, undo canvas back to Content A and queue a failing info update.
    act(() => {
      mind.nodeData.topic = 'Content A';
      mind.bus.fire('operation', { name: 'finishEdit', target: mind.nodeData });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '编辑信息' }));
    });
    await waitFor(() => {
      expect(screen.getByText('编辑思维导图信息')).toBeTruthy();
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^确\s*定$|^确定$/ }));
    });

    await act(async () => {
      saveDeferred.resolve({ statusCode: 200 });
      await saveDeferred.promise;
    });

    // Content B is now the server baseline while canvas holds Content A, so dirty state must stay true.
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(2);
      expect(screen.getByText('未保存')).toBeTruthy();
    });

    await act(async () => {
      infoDeferred.reject(new Error('network failure'));
      await infoDeferred.promise.catch(() => {});
    });

    await waitFor(() => {
      expect(apiCalls.messageError).toContain('更新失败');
      expect(screen.getByText('未保存')).toBeTruthy();
    });
  });

  it('queues reopened writes for the same record id behind an in-flight save across A -> B -> A navigation', async () => {
    const records: Record<string, any> = {
      'map-a': {
        _id: 'map-a',
        title: 'Map A',
        description: '',
        content: JSON.stringify({
          nodeData: { id: 'root-a', topic: 'Initial A', children: [] },
          direction: 2,
        }),
      },
      'map-b': {
        _id: 'map-b',
        title: 'Map B',
        description: '',
        content: JSON.stringify({
          nodeData: { id: 'root-b', topic: 'Initial B', children: [] },
          direction: 2,
        }),
      },
    };
    let persistedAContent = records['map-a'].content;

    mockState.getMindMapById = async (id: string) => ({ data: { ...records[id] } });
    const deferreds: Array<ReturnType<typeof createDeferred<any>>> = [];
    mockState.updateMindMap = (id: string, payload: any) => {
      const deferred = createDeferred<any>();
      deferreds.push(deferred);
      const originalResolve = deferred.resolve;
      deferred.resolve = (val: any) => {
        if (id === 'map-a') {
          persistedAContent = payload.content;
        }
        originalResolve(val);
      };
      return deferred.promise;
    };

    mockState.currentSearch = '?id=map-a';
    render(<MindMapEditor />);

    await waitFor(() => {
      expect(mockState.instances).toHaveLength(1);
      expect(screen.getByText('Map A')).toBeTruthy();
    });

    // Edit Map A to Old Epoch and trigger save while server keeps it pending.
    const mindA1 = mockState.instances[0];
    act(() => {
      mindA1.nodeData.topic = 'Old Epoch';
      mindA1.bus.fire('operation', { name: 'finishEdit', target: mindA1.nodeData });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });
    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(1);
    });

    // Navigate A -> B -> A while Old Epoch save is still in flight.
    act(() => {
      mockState.currentSearch = '?id=map-b';
      Array.from(mockState.listeners).forEach((listener) =>
        listener({ location: { search: '?id=map-b' } }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText('Map B')).toBeTruthy();
    });

    act(() => {
      mockState.currentSearch = '?id=map-a';
      Array.from(mockState.listeners).forEach((listener) =>
        listener({ location: { search: '?id=map-a' } }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText('Map A')).toBeTruthy();
      expect(mockState.instances).toHaveLength(3);
    });

    const mindA2 = mockState.instances[2];
    act(() => {
      mindA2.nodeData.topic = 'New Epoch';
      mindA2.bus.fire('operation', { name: 'finishEdit', target: mindA2.nodeData });
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /保存 \(Ctrl\+S\)/ }));
    });

    // Reopened write for map-a must wait behind the in-flight Old Epoch request.
    await Promise.resolve();
    expect(apiCalls.updateMindMap).toHaveLength(1);

    await act(async () => {
      deferreds[0].resolve({ statusCode: 200 });
      await deferreds[0].promise;
    });

    await waitFor(() => {
      expect(apiCalls.updateMindMap).toHaveLength(2);
    });
    expect(JSON.parse(apiCalls.updateMindMap[1][1].content).nodeData.topic).toBe('New Epoch');

    await act(async () => {
      deferreds[1].resolve({ statusCode: 200 });
      await deferreds[1].promise;
    });

    expect(JSON.parse(persistedAContent).nodeData.topic).toBe('New Epoch');
    await waitFor(() => {
      expect(screen.getByText('已保存')).toBeTruthy();
    });
  });
});
