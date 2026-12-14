// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SeriesNavBar from '../components/SeriesNavBar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../components/Link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const jsonOk = (data: unknown) =>
  new Response(JSON.stringify({ statusCode: 200, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const flushAsync = async (rounds = 4) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

describe('SeriesNavBar', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  const mount = async (articleId: number) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<SeriesNavBar articleId={articleId} openArticleLinksInNewWindow={false} />);
    });
    await flushAsync();
  };

  it('renders nothing when an article does not belong to any published series', async () => {
    const fetchMock = vi.fn(async (_input: string) => jsonOk({ series: [] }));
    vi.stubGlobal('fetch', fetchMock);
    await mount(101);
    expect(container!.querySelector('[data-testid="series-nav-bar"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/public/article/101/series');
  });

  it('renders single series navigation, switches across multiple series, and loads TOC drawer on demand', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes('/api/public/article/20/series')) {
        return jsonOk({
          series: [
            {
              id: 1,
              slug: 'pg-series',
              title: 'PostgreSQL Mastery',
              chapter: 2,
              total: 3,
              previous: { id: 10, title: 'Intro', pathname: 'pg-intro' },
              next: { id: 30, title: 'Indexes', pathname: 'pg-indexes' },
            },
            {
              id: 2,
              slug: 'web-series',
              title: 'Web Lab',
              chapter: 1,
              total: 2,
              previous: null,
              next: { id: 40, title: 'Canvas', pathname: 'canvas' },
            },
          ],
        });
      }
      if (url.includes('/api/public/series/web-series/items')) {
        return jsonOk({
          series: { id: 2, slug: 'web-series', title: 'Web Lab', publishedCount: 2 },
          items: [
            { id: 20, title: 'Current Post', pathname: 'current', contentFormat: 'markdown', position: 1 },
            { id: 40, title: 'Canvas', pathname: 'canvas', contentFormat: 'html', position: 2 },
          ],
          total: 2,
          page: 1,
          pageSize: 30,
        });
      }
      return new Response(JSON.stringify({ statusCode: 404 }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await mount(20);

    expect(container!.querySelector('[data-testid="series-nav-progress"]')?.textContent).toContain(
      '2 / 3',
    );
    expect(container!.querySelector('[data-testid="series-prev-link"]')?.getAttribute('href')).toBe(
      '/post/pg-intro',
    );
    expect(container!.querySelector('[data-testid="series-next-link"]')?.getAttribute('href')).toBe(
      '/post/pg-indexes',
    );
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/public/series/')),
    ).toBe(false);

    const switcher = container!.querySelector('[data-testid="series-nav-switcher"]') as HTMLSelectElement;
    expect(switcher).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(switcher, '2');
      switcher.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="series-nav-progress"]')?.textContent).toContain(
      '1 / 2',
    );

    const openBtn = container!.querySelector('[data-testid="series-toc-open-btn"]') as HTMLButtonElement;
    await act(async () => {
      openBtn.click();
    });
    await flushAsync();

    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).includes('/api/public/series/web-series/items?page=1&pageSize=30'),
      ),
    ).toBe(true);
    const drawer = container!.querySelector('[data-testid="series-toc-drawer"]');
    expect(drawer).toBeTruthy();
    expect(drawer!.textContent).toContain('Canvas');
    expect(drawer!.textContent).toContain('HTML');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container!.querySelector('[data-testid="series-toc-drawer"]')).toBeNull();
  });

  it('ignores stale out-of-order TOC responses when switching series while a request is pending', async () => {
    let resolveSeriesOne!: (value: Response) => void;
    const seriesOnePromise = new Promise<Response>((resolve) => {
      resolveSeriesOne = resolve;
    });

    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes('/api/public/article/20/series')) {
        return jsonOk({
          series: [
            {
              id: 1,
              slug: 'slow-series',
              title: 'Slow Series',
              chapter: 1,
              total: 1,
              previous: null,
              next: null,
            },
            {
              id: 2,
              slug: 'fast-series',
              title: 'Fast Series',
              chapter: 1,
              total: 1,
              previous: null,
              next: null,
            },
          ],
        });
      }
      if (url.includes('/api/public/series/slow-series/items')) {
        return await seriesOnePromise;
      }
      if (url.includes('/api/public/series/fast-series/items')) {
        return jsonOk({
          series: { id: 2, slug: 'fast-series', title: 'Fast Series', publishedCount: 1 },
          items: [
            { id: 202, title: 'Fast Chapter Two', pathname: 'fast-2', contentFormat: 'markdown', position: 1 },
          ],
          total: 1,
          page: 1,
          pageSize: 30,
        });
      }
      return new Response(JSON.stringify({ statusCode: 404 }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await mount(20);

    const openBtn = container!.querySelector('[data-testid="series-toc-open-btn"]') as HTMLButtonElement;
    await act(async () => {
      openBtn.click();
    });

    const switcher = container!.querySelector('[data-testid="series-nav-switcher"]') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(switcher, '2');
      switcher.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushAsync();

    const drawer = container!.querySelector('[data-testid="series-toc-drawer"]');
    expect(drawer?.textContent).toContain('Fast Chapter Two');

    await act(async () => {
      resolveSeriesOne(
        jsonOk({
          series: { id: 1, slug: 'slow-series', title: 'Slow Series', publishedCount: 1 },
          items: [
            { id: 101, title: 'Slow Chapter One', pathname: 'slow-1', contentFormat: 'markdown', position: 1 },
          ],
          total: 1,
          page: 1,
          pageSize: 30,
        }),
      );
    });
    await flushAsync();

    expect(container!.querySelector('[data-testid="series-toc-drawer"]')?.textContent).toContain(
      'Fast Chapter Two',
    );
    expect(container!.querySelector('[data-testid="series-toc-drawer"]')?.textContent).not.toContain(
      'Slow Chapter One',
    );
  });
});
