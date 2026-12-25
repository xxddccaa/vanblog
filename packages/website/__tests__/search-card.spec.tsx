// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    target,
    onClick,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    target?: string;
    onClick?: () => void;
    className?: string;
  }) => React.createElement('a', { href, target, onClick, className }, children),
}));

vi.mock('../components/KeyCard', () => ({
  default: ({ type }: { type: string }) => React.createElement('span', { 'data-keycard': type }, type),
}));

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const setInputValue = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('React', React);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderSearchCard = async (visible = true, setVisible = vi.fn()) => {
  const { default: SearchCard } = await import('../components/SearchCard');
  await act(async () => {
    root.render(
      React.createElement(SearchCard, {
        visible,
        setVisible,
        openArticleLinksInNewWindow: false,
      }),
    );
  });
  return {
    setVisible,
    input: container.querySelector('input') as HTMLInputElement,
  };
};

describe('SearchCard progressive hybrid search', () => {
  it('debounces 180ms and skips Phase 2 hybrid search when semanticEnabled is false', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        statusCode: 200,
        data: {
          total: 1,
          mode: 'keyword',
          semanticEnabled: false,
          pgvectorAvailable: true,
          data: [
            {
              id: 101,
              type: 'article',
              pathname: 'fast-search',
              title: 'Fast Search Architecture',
              category: 'Architecture',
              createdAt: '2026-02-01T00:00:00.000Z',
              updatedAt: '2026-02-01T00:00:00.000Z',
              heading: 'BM25 Ranking',
              headingAnchor: 'BM25 Ranking',
              matchType: 'keyword',
              snippetSegments: [
                { text: 'Use ', highlight: false },
                { text: 'BM25', highlight: true },
                { text: ' <script>alert(1)</script>', highlight: false },
              ],
            },
          ],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();

    await act(async () => {
      setInputValue(input, 'BM25');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(179);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/search?value=BM25&mode=keyword');

    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/post/fast-search#BM25%20Ranking');
    expect(container.textContent).toContain('Fast Search Architecture');
    expect(container.textContent).toContain('# BM25 Ranking');
    expect(container.textContent).toContain('关键词');
    expect(container.textContent).not.toContain('语义扩展中');

    const mark = container.querySelector('mark');
    expect(mark?.textContent).toBe('BM25');
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('skips Phase 2 hybrid search when pgvectorAvailable is false', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        statusCode: 200,
        data: {
          total: 1,
          mode: 'keyword',
          semanticEnabled: true,
          pgvectorAvailable: false,
          data: [
            {
              id: 5,
              type: 'article',
              title: 'Fallback Keyword Only',
              createdAt: '2026-02-01T00:00:00.000Z',
              updatedAt: '2026-02-01T00:00:00.000Z',
              matchType: 'keyword',
              snippet: 'Keyword match',
            },
          ],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();
    await act(async () => {
      setInputValue(input, 'fallback');
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Fallback Keyword Only');
    expect(container.textContent).not.toContain('语义扩展中');
  });

  it('runs Phase 1 keyword then Phase 2 hybrid when semanticEnabled and pgvectorAvailable are both true', async () => {
    const hybridDeferred = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 1,
            mode: 'keyword',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [
              {
                id: 1,
                type: 'article',
                title: 'Keyword Hit',
                createdAt: '2026-02-02T00:00:00.000Z',
                updatedAt: '2026-02-02T00:00:00.000Z',
                matchType: 'keyword',
                snippet: 'Keyword preview',
              },
            ],
          },
        }),
      )
      .mockImplementationOnce(() => hybridDeferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();

    await act(async () => {
      setInputValue(input, 'vector search');
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/public/search?value=vector+search&mode=keyword');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/public/search?value=vector+search&mode=hybrid');
    expect(container.textContent).toContain('Keyword Hit');
    expect(container.textContent).toContain('语义扩展中…');

    await act(async () => {
      hybridDeferred.resolve(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 2,
            mode: 'hybrid',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [
              {
                id: 1,
                type: 'article',
                title: 'Keyword Hit',
                createdAt: '2026-02-02T00:00:00.000Z',
                updatedAt: '2026-02-02T00:00:00.000Z',
                matchType: 'hybrid',
                snippet: 'Merged hybrid preview',
              },
              {
                id: 2,
                type: 'moment',
                title: 'Vector Moment',
                createdAt: '2026-02-03T00:00:00.000Z',
                updatedAt: '2026-02-03T00:00:00.000Z',
                matchType: 'semantic',
                snippet: 'Semantic moment hit',
              },
            ],
          },
        }),
      );
      await hybridDeferred.promise;
    });

    expect(container.textContent).not.toContain('语义扩展中…');
    expect(container.textContent).toContain('Vector Moment');
    expect(container.textContent).toContain('混合');
    expect(container.textContent).toContain('动态');

    const links = Array.from(container.querySelectorAll('a'));
    expect(links[1].getAttribute('href')).toBe('/moment');
  });

  it('shows semantic expansion status instead of empty state when Phase 1 has zero keyword hits', async () => {
    const hybridDeferred = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 0,
            mode: 'keyword',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [],
          },
        }),
      )
      .mockImplementationOnce(() => hybridDeferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();

    await act(async () => {
      setInputValue(input, 'zero keyword overlap');
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(container.textContent).toContain('语义扩展中…');
    expect(container.textContent).not.toContain('暂无结果');

    await act(async () => {
      hybridDeferred.resolve(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 1,
            mode: 'hybrid',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [
              {
                id: 19,
                type: 'article',
                pathname: 'semantic-only',
                title: 'Conceptual Match',
                createdAt: '2026-02-04T00:00:00.000Z',
                updatedAt: '2026-02-04T00:00:00.000Z',
                matchType: 'semantic',
                snippet: 'Pure semantic result',
              },
            ],
          },
        }),
      );
      await hybridDeferred.promise;
    });

    expect(container.textContent).toContain('Conceptual Match');
    expect(container.textContent).toContain('语义');
  });

  it('shows temporary error when Phase 1 has zero hits and Phase 2 hybrid request fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 0,
            mode: 'keyword',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [],
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ message: 'Internal Server Error' }, 500));
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();

    await act(async () => {
      setInputValue(input, 'semantic outage');
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(container.textContent).toContain('搜索暂时不可用，请稍后重试');
  });

  it('aborts in-flight requests on input change, clear, and Escape, ignoring late responses', async () => {
    const signals: AbortSignal[] = [];
    const firstDeferred = createDeferred<Response>();
    const secondHybridDeferred = createDeferred<Response>();

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.signal) {
        signals.push(init.signal);
      }
      if (url.includes('value=first')) {
        return firstDeferred.promise;
      }
      if (url.includes('mode=keyword')) {
        return Promise.resolve(
          jsonResponse({
            statusCode: 200,
            data: {
              total: 1,
              mode: 'keyword',
              semanticEnabled: true,
              pgvectorAvailable: true,
              data: [
                {
                  id: 88,
                  type: 'article',
                  title: 'Second Query Result',
                  createdAt: '2026-02-05T00:00:00.000Z',
                  updatedAt: '2026-02-05T00:00:00.000Z',
                  matchType: 'keyword',
                  snippet: 'Fresh hit',
                },
              ],
            },
          }),
        );
      }
      return secondHybridDeferred.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const setVisible = vi.fn();
    const { input } = await renderSearchCard(true, setVisible);

    await act(async () => {
      setInputValue(input, 'first');
      await vi.advanceTimersByTimeAsync(180);
    });

    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    await act(async () => {
      setInputValue(input, 'second');
    });
    expect(signals[0].aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(180);
    });
    // Both Phase 1 (keyword) and Phase 2 (hybrid) for 'second' share the same AbortSignal.
    expect(signals).toHaveLength(3);
    expect(signals[1]).toBe(signals[2]);
    expect(signals[1].aborted).toBe(false);
    expect(container.textContent).toContain('Second Query Result');

    // Late resolution of the aborted first request must never overwrite newer results.
    await act(async () => {
      firstDeferred.resolve(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 1,
            mode: 'keyword',
            semanticEnabled: false,
            pgvectorAvailable: false,
            data: [
              {
                id: 77,
                type: 'article',
                title: 'Stale First Result',
                createdAt: '2026-02-01T00:00:00.000Z',
                updatedAt: '2026-02-01T00:00:00.000Z',
                matchType: 'keyword',
                snippet: 'Stale hit',
              },
            ],
          },
        }),
      );
      await firstDeferred.promise;
    });

    expect(container.textContent).toContain('Second Query Result');
    expect(container.textContent).not.toContain('Stale First Result');

    // Clicking clear aborts the in-flight Phase 2 request and resets UI.
    const clearBtn = container.querySelector('button[aria-label="清空搜索"]') as HTMLButtonElement;
    await act(async () => {
      clearBtn.click();
    });
    expect(signals[1].aborted).toBe(true);
    expect(container.textContent).toContain('请输入并搜索');

    // Escape closes the modal and aborts any newly started request.
    await act(async () => {
      setInputValue(input, 'second');
      await vi.advanceTimersByTimeAsync(180);
    });
    expect(signals).toHaveLength(5);
    expect(signals[3]).toBe(signals[4]);
    expect(signals[3].aborted).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(signals[3].aborted).toBe(true);
    expect(setVisible).toHaveBeenCalledWith(false);
  });

  it('sets maxLength=200 and suppresses search requests during Chinese IME composition', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        statusCode: 200,
        data: {
          total: 0,
          mode: 'keyword',
          semanticEnabled: false,
          pgvectorAvailable: false,
          data: [],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { input } = await renderSearchCard();
    expect(input.getAttribute('maxlength')).toBe('200');

    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      setInputValue(input, 'zhong');
      await vi.advanceTimersByTimeAsync(250);
      setInputValue(input, 'zhongguo');
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      setInputValue(input, '中国');
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中国' }));
      await vi.advanceTimersByTimeAsync(179);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `/api/public/search?value=${encodeURIComponent('中国')}&mode=keyword`,
    );
  });
});
