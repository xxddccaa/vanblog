import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  getSearchSetting: vi.fn(),
  updateSearchSetting: vi.fn(),
  testSearchEmbedding: vi.fn(),
  getSearchStatus: vi.fn(),
  getSearchReindexStatus: vi.fn(),
  triggerSearchReindex: vi.fn(),
};

vi.mock('@/services/van-blog/api', () => ({
  getSearchSetting: () => mockState.getSearchSetting(),
  updateSearchSetting: (body: any) => mockState.updateSearchSetting(body),
  testSearchEmbedding: (body: any) => mockState.testSearchEmbedding(body),
  getSearchStatus: () => mockState.getSearchStatus(),
  getSearchReindexStatus: () => mockState.getSearchReindexStatus(),
  triggerSearchReindex: (body: any) => mockState.triggerSearchReindex(body),
}));

let SearchTab: React.ComponentType;

const makeDefaultSetting = (overrides: Record<string, any> = {}) => ({
  semanticEnabled: false,
  baseUrl: 'https://api.siliconflow.cn/v1',
  apiKey: '',
  apiKeySet: true,
  model: 'BAAI/bge-m3',
  dimensions: 1024,
  ...overrides,
});

const makeDefaultStatus = (overrides: Record<string, any> = {}) => ({
  pgvectorAvailable: true,
  vectorDimensions: 1024,
  totalChunks: 120,
  publicChunks: 90,
  adminChunks: 30,
  embeddedChunks: 100,
  pendingEmbeddingChunks: 20,
  reindex: {
    running: false,
    phase: 'idle',
    totalSources: 50,
    processedSources: 50,
    totalChunks: 120,
    publicChunks: 90,
    adminChunks: 30,
    embeddedChunks: 100,
    pendingChunks: 20,
    dimensions: 1024,
    pgvectorAvailable: true,
    semanticEnabled: false,
  },
  ...overrides,
});

beforeAll(async () => {
  SearchTab = (await import('./Search')).default;
}, 60000);

describe('SystemConfig SearchTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.getSearchSetting.mockResolvedValue({
      statusCode: 200,
      data: makeDefaultSetting(),
    });
    mockState.getSearchStatus.mockResolvedValue({
      statusCode: 200,
      data: makeDefaultStatus(),
    });
    mockState.updateSearchSetting.mockImplementation(async (body: any) => ({
      statusCode: 200,
      data: makeDefaultSetting({
        semanticEnabled: Boolean(body.semanticEnabled),
        baseUrl: body.baseUrl ?? 'https://api.siliconflow.cn/v1',
        apiKeySet: body.apiKey === null ? false : Boolean(body.apiKey || true),
        model: body.model ?? 'BAAI/bge-m3',
        dimensions: body.dimensions ?? 1024,
      }),
    }));
    mockState.testSearchEmbedding.mockResolvedValue({
      statusCode: 200,
      data: {
        ok: true,
        model: 'BAAI/bge-m3',
        dimensions: 1024,
        expectedDimensions: 1024,
        dimensionMismatch: false,
        latencyMs: 142,
        pgvectorAvailable: true,
        message: 'Embedding endpoint is reachable',
      },
    });
    mockState.getSearchReindexStatus.mockResolvedValue({
      statusCode: 200,
      data: {
        ...makeDefaultStatus().reindex,
        running: false,
        phase: 'completed',
      },
    });
    mockState.triggerSearchReindex.mockResolvedValue({
      statusCode: 200,
      data: {
        ...makeDefaultStatus().reindex,
        running: true,
        phase: 'syncing_chunks',
        processedSources: 10,
      },
    });
    vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
    vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('renders degraded alert and disables backfill-missing button when pgvector is unavailable', async () => {
    mockState.getSearchSetting.mockResolvedValueOnce({
      statusCode: 200,
      data: makeDefaultSetting({ semanticEnabled: true }),
    });
    mockState.getSearchStatus.mockResolvedValueOnce({
      statusCode: 200,
      data: makeDefaultStatus({
        pgvectorAvailable: false,
        embeddedChunks: 0,
        pendingEmbeddingChunks: 115,
      }),
    });

    render(<SearchTab />);

    await waitFor(() => {
      expect(screen.getByText('未检测到 pgvector，当前仅使用中文预分词关键词索引')).toBeTruthy();
    });

    expect(screen.getByText('未检测到 pgvector')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('90')).toBeTruthy();
    expect(screen.getByText('30')).toBeTruthy();
    expect(screen.getByText('115')).toBeTruthy();

    const backfillBtn = screen.getByRole('button', { name: '仅补算缺失向量' }) as HTMLButtonElement;
    expect(backfillBtn.disabled).toBe(true);
  });

  it('renders pgvector active badge and preserves masked apiKey unless explicitly cleared', async () => {
    render(<SearchTab />);

    await waitFor(() => {
      expect(screen.getByText('已启用 pgvector')).toBeTruthy();
    });

    const apiKeyInput = screen.getByPlaceholderText('已保存密钥，留空保持不变') as HTMLInputElement;
    expect(apiKeyInput).toBeTruthy();

    const backfillBtn = screen.getByRole('button', { name: '仅补算缺失向量' }) as HTMLButtonElement;
    expect(backfillBtn.disabled).toBe(true);

    // Save without changing apiKey: omits apiKey from payload to keep stored secret.
    fireEvent.click(screen.getByRole('button', { name: /保存配置/ }));
    await waitFor(() => {
      expect(mockState.updateSearchSetting).toHaveBeenCalledWith({
        semanticEnabled: false,
        baseUrl: 'https://api.siliconflow.cn/v1',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      });
    });

    // Clear saved apiKey explicitly and save: sends apiKey: null.
    fireEvent.click(screen.getByRole('button', { name: '清空已保存密钥' }));
    expect(screen.getByPlaceholderText('保存后将清空已保存的密钥')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /保存配置/ }));
    await waitFor(() => {
      expect(mockState.updateSearchSetting).toHaveBeenLastCalledWith({
        semanticEnabled: false,
        baseUrl: 'https://api.siliconflow.cn/v1',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
        apiKey: null,
      });
    });
  });

  it('tests embedding connectivity and shows success and dimension mismatch alerts', async () => {
    render(<SearchTab />);

    await waitFor(() => {
      expect(screen.getByText('已启用 pgvector')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /测试连通性/ }));
    await waitFor(() => {
      expect(mockState.testSearchEmbedding).toHaveBeenCalledWith({
        baseUrl: 'https://api.siliconflow.cn/v1',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      });
      expect(screen.getByText('连通性测试成功（耗时 142 ms）')).toBeTruthy();
    });

    mockState.testSearchEmbedding.mockResolvedValueOnce({
      statusCode: 200,
      data: {
        ok: false,
        model: 'text-embedding-3-small',
        dimensions: 1536,
        expectedDimensions: 1024,
        dimensionMismatch: true,
        latencyMs: 95,
        pgvectorAvailable: true,
        message: 'Model returned 1536 dimensions instead of 1024',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /测试连通性/ }));
    await waitFor(() => {
      expect(screen.getByText('向量维度不匹配')).toBeTruthy();
      expect(screen.getByText(/接口返回维度：1536，当前配置维度：1024/)).toBeTruthy();
    });

    mockState.testSearchEmbedding.mockResolvedValueOnce({
      statusCode: 400,
      message: 'Embedding gateway rejected request',
    });

    fireEvent.click(screen.getByRole('button', { name: /测试连通性/ }));
    await waitFor(() => {
      expect(screen.getByText('连通性测试失败')).toBeTruthy();
      expect(screen.getByText('Embedding gateway rejected request')).toBeTruthy();
    });
  });

  it('shows dimension change warning, saves semantic setting, and enables backfill-missing action', async () => {
    render(<SearchTab />);

    await waitFor(() => {
      expect(screen.getByText('已启用 pgvector')).toBeTruthy();
    });

    const switchEl = screen.getByRole('switch');
    fireEvent.click(switchEl);

    const dimensionsInput = screen.getByRole('spinbutton');
    fireEvent.change(dimensionsInput, { target: { value: '1536' } });

    await waitFor(() => {
      expect(
        screen.getByText(/检测到向量维度已从 1024 调整为 1536/),
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /保存配置/ }));
    await waitFor(() => {
      expect(mockState.updateSearchSetting).toHaveBeenCalledWith({
        semanticEnabled: true,
        baseUrl: 'https://api.siliconflow.cn/v1',
        model: 'BAAI/bge-m3',
        dimensions: 1536,
      });
      expect(message.success).toHaveBeenCalledWith('搜索配置已保存');
    });

    const backfillBtn = screen.getByRole('button', { name: '仅补算缺失向量' }) as HTMLButtonElement;
    expect(backfillBtn.disabled).toBe(false);
  });

  it('triggers full reindex and polls status until completion then stops cleanly', async () => {
    const originalSetInterval = window.setInterval.bind(window);
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');

    let pollCallback: (() => Promise<void> | void) | null = null;
    setIntervalSpy.mockImplementation(((cb: any, delay?: number, ...args: any[]) => {
      // Capture only the 2000ms reindex polling interval so waitFor timers still work normally.
      if (delay === 2000) {
        pollCallback = cb;
        return 123 as any;
      }
      return originalSetInterval(cb, delay, ...args);
    }) as any);

    mockState.getSearchReindexStatus
      .mockResolvedValueOnce({
        statusCode: 200,
        data: {
          running: true,
          phase: 'embedding_backfill',
          totalSources: 50,
          processedSources: 50,
          totalChunks: 120,
          publicChunks: 90,
          adminChunks: 30,
          embeddedChunks: 60,
          pendingChunks: 60,
          dimensions: 1024,
          pgvectorAvailable: true,
          semanticEnabled: true,
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: {
          running: false,
          phase: 'completed',
          totalSources: 50,
          processedSources: 50,
          totalChunks: 120,
          publicChunks: 90,
          adminChunks: 30,
          embeddedChunks: 120,
          pendingChunks: 0,
          dimensions: 1024,
          pgvectorAvailable: true,
          semanticEnabled: true,
        },
      });

    render(<SearchTab />);

    await waitFor(() => {
      expect(screen.getByText('已启用 pgvector')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /重建全站索引/ }));

    await waitFor(() => {
      expect(mockState.triggerSearchReindex).toHaveBeenCalledWith({ backfillEmbeddings: true });
      expect(screen.getByTestId('search-reindex-progress')).toBeTruthy();
      expect(screen.getByText('正在同步文本分块索引')).toBeTruthy();
      expect(setIntervalSpy).toHaveBeenCalled();
    });

    expect(pollCallback).toBeTruthy();

    await act(async () => {
      await pollCallback?.();
    });

    await waitFor(() => {
      expect(mockState.getSearchReindexStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText('正在生成语义向量')).toBeTruthy();
    });

    await act(async () => {
      await pollCallback?.();
    });

    await waitFor(() => {
      expect(mockState.getSearchReindexStatus).toHaveBeenCalledTimes(2);
      expect(clearIntervalSpy).toHaveBeenCalledWith(123);
      expect(screen.queryByTestId('search-reindex-progress')).toBeNull();
      expect(message.success).toHaveBeenCalledWith('搜索索引重建完成');
    });
  });
});
