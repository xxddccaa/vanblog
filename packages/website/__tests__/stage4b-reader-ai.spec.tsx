// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', () => ({
  default: React.forwardRef(function MockLink(
    { children, href, ...rest }: any,
    ref: React.Ref<HTMLAnchorElement>,
  ) {
    return React.createElement('a', { href, ref, ...rest }, children);
  }),
}));

vi.mock('../components/KeyCard', () => ({
  default: ({ type }: { type: string }) =>
    React.createElement('span', { 'data-keycard': type }, type),
}));

vi.mock('../components/Link', () => ({
  default: ({ children, href, ...rest }: any) =>
    React.createElement('a', { href, ...rest }, children),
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

describe('Stage 4B reader UX and AI endpoints', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('serves /llms.txt for public sites and returns 404 with private no-store for privateSite', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            rssEnabled: true,
            meta: {
              siteInfo: {
                siteName: 'Demo Blog',
                siteDesc: 'Engineering notes',
                author: 'Alice',
                baseUrl: 'https://demo.example.com',
                privateSite: 'false',
                showRSS: 'true',
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            total: 3,
            articles: [
              {
                id: 1,
                pathname: 'public-md',
                title: 'Public Markdown',
                summary: 'Great post',
                contentFormat: 'markdown',
                private: false,
                hidden: false,
                publicDiscoverable: true,
              },
              {
                id: 2,
                pathname: 'secret-post',
                title: 'Secret Post',
                contentFormat: 'markdown',
                private: true,
              },
              {
                id: 3,
                pathname: 'html-demo',
                title: 'HTML Demo',
                contentFormat: 'html',
                private: false,
              },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          statusCode: 200,
          data: {
            meta: {
              siteInfo: {
                privateSite: 'true',
              },
            },
          },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { GET } = await import('../app/llms.txt/route');
    const publicRes = await GET();
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers.get('content-type')).toContain('text/plain');
    const text = await publicRes.text();
    expect(text).toContain('# Demo Blog');
    expect(text).toContain('https://demo.example.com/post/public-md.md');
    expect(text).toContain('https://demo.example.com/post/html-demo');
    expect(text).not.toContain('Secret Post');

    const privateRes = await GET();
    expect(privateRes.status).toBe(404);
    expect(privateRes.headers.get('cache-control')).toContain('no-store');
    expect(privateRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'down' }, 503));
    const missingMetaRes = await GET();
    expect(missingMetaRes.status).toBe(503);
    expect(missingMetaRes.headers.get('cdn-cache-control')).toBe('no-store');
  });

  it('proxies /post/[id]/raw with session token forwarding and no internal token bypass', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('---\ntitle: "Hi"\n---\n\n# Hi\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=0, must-revalidate',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { GET } = await import('../app/(rich)/post/[id]/raw/route');
    const req = new NextRequest('http://localhost:3001/post/hello/raw', {
      headers: { cookie: 'vanblog_token=session-abc' },
    });
    const res = await GET(req, { params: Promise.resolve({ id: 'hello' }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    const [, fetchInit] = fetchMock.mock.calls[0];
    expect(fetchInit.headers.token).toBe('session-abc');
    expect(fetchInit.headers['x-vanblog-internal-token']).toBeUndefined();
  });

  it('supports keyboard ArrowDown/ArrowUp/Enter navigation and dialog ARIA in SearchCard', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        statusCode: 200,
        data: {
          total: 2,
          mode: 'keyword',
          semanticEnabled: false,
          pgvectorAvailable: false,
          data: [
            {
              id: 11,
              type: 'article',
              pathname: 'first-hit',
              title: 'First Hit',
              createdAt: '2026-02-01T00:00:00.000Z',
              updatedAt: '2026-02-01T00:00:00.000Z',
              matchType: 'keyword',
            },
            {
              id: 12,
              type: 'article',
              pathname: 'second-hit',
              title: 'Second Hit',
              createdAt: '2026-02-02T00:00:00.000Z',
              updatedAt: '2026-02-02T00:00:00.000Z',
              matchType: 'keyword',
            },
          ],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const setVisible = vi.fn();
    const { default: SearchCard } = await import('../components/SearchCard');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible,
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');

    const input = container.querySelector('input') as HTMLInputElement;
    await act(async () => {
      setInputValue(input, 'hit');
      await vi.advanceTimersByTimeAsync(180);
    });

    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(2);
    const secondClickSpy = vi.fn((e: Event) => e.preventDefault());
    links[1].addEventListener('click', secondClickSpy);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    });
    expect(links[0].getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    });
    expect(links[1].getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    });
    expect(secondClickSpy).toHaveBeenCalledTimes(1);
    expect(setVisible).toHaveBeenCalledWith(false);
  });

  it('opens SeriesNavBar TOC drawer directly on the current chapter page', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes('/api/public/article/35/series')) {
        return jsonResponse({
          statusCode: 200,
          data: {
            series: [
              {
                id: 9,
                slug: 'long-series',
                title: 'Long Series',
                chapter: 35,
                total: 50,
                previous: null,
                next: null,
              },
            ],
          },
        });
      }
      if (url.includes('/api/public/series/long-series/items')) {
        return jsonResponse({
          statusCode: 200,
          data: {
            series: { id: 9, slug: 'long-series', title: 'Long Series', publishedCount: 50 },
            items: [
              {
                id: 35,
                title: 'Chapter 35',
                pathname: 'ch-35',
                contentFormat: 'markdown',
                position: 35,
              },
            ],
            total: 50,
            page: 2,
            pageSize: 30,
          },
        });
      }
      return jsonResponse({ statusCode: 404 }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { default: SeriesNavBar } = await import('../components/SeriesNavBar');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(SeriesNavBar, {
          articleId: 35,
          openArticleLinksInNewWindow: false,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const openBtn = container.querySelector(
      '[data-testid="series-toc-open-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      openBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).includes('/api/public/series/long-series/items?page=2&pageSize=30'),
      ),
    ).toBe(true);
  });

  it('shows TocMobile floating drawer trigger after scrolling and closes on Escape', async () => {
    const { default: TocMobile } = await import('../components/TocMobile');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    Object.defineProperty(window, 'pageYOffset', { value: 400, configurable: true });
    await act(async () => {
      root!.render(
        React.createElement(TocMobile, {
          items: [
            { index: 0, level: 2, text: 'Overview', listNo: '1' } as any,
          ],
        }),
      );
    });

    const fab = container.querySelector('[data-testid="mobile-toc-fab"]') as HTMLButtonElement;
    expect(fab).not.toBeNull();

    await act(async () => {
      fab.click();
    });
    expect(container.querySelector('[data-testid="mobile-toc-drawer"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[data-testid="mobile-toc-drawer"]')).toBeNull();
  });
});
