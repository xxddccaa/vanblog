import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('server render performance optimizations', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.doUnmock('bytemd');
    vi.doUnmock('react');
  });

  it('reuses cached server markdown processors by (codeMaxLines, summary) without mixing modes', async () => {
    vi.resetModules();
    const actualBytemd = await vi.importActual<typeof import('bytemd')>('bytemd');
    const getProcessorSpy = vi.fn(actualBytemd.getProcessor);
    const serverProcessorBuildCount = () =>
      getProcessorSpy.mock.calls.filter(
        ([opts]) => Array.isArray(opts?.plugins) && opts.plugins.length > 0,
      ).length;

    vi.doMock('bytemd', () => ({
      ...actualBytemd,
      getProcessor: getProcessorSpy,
    }));

    const { renderHomeArticles, renderMarkdownToHtml } = await import('../utils/renderMarkdown');

    const md = [
      '# Heading One',
      '',
      '```html-preview title="Demo"',
      '<div>interactive</div>',
      '```',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    const fullHtmlA = renderMarkdownToHtml(md);
    const fullHtmlB = renderMarkdownToHtml(md, 15);
    const fullHtmlDifferentLines = renderMarkdownToHtml(md, 25);

    expect(fullHtmlA).toBe(fullHtmlB);
    expect(fullHtmlA).toContain('data-vb-html-preview="true"');
    expect(fullHtmlA).toMatch(/<h1[^>]*data-id="Heading One"/);
    expect(fullHtmlDifferentLines).toContain('data-vb-html-preview="true"');
    // Default undefined and explicit 15 share one cache key; 25 allocates a second entry.
    expect(serverProcessorBuildCount()).toBe(2);

    const [summaryArticleA, summaryArticleB] = renderHomeArticles(
      [
        {
          id: 1,
          title: 'A',
          content: md,
          private: false,
          createdAt: '',
          updatedAt: '',
          category: 'Tech',
          tags: [],
          top: 0,
        },
        {
          id: 2,
          title: 'B',
          content: md,
          private: false,
          createdAt: '',
          updatedAt: '',
          category: 'Tech',
          tags: [],
          top: 0,
        },
      ],
      15,
    );

    expect(serverProcessorBuildCount()).toBe(3);
    expect(summaryArticleA.summaryHtml).toContain('vb-html-preview-summary');
    expect(summaryArticleA.summaryHtml).toContain('<h3>Heading One</h3>');
    expect(summaryArticleB.summaryHtml).toBe(summaryArticleA.summaryHtml);

    // Calling home rendering again with the same codeMaxLines hits the cached summary processor.
    renderHomeArticles([
      {
        id: 3,
        title: 'C',
        content: md,
        private: false,
        createdAt: '',
        updatedAt: '',
        category: 'Tech',
        tags: [],
        top: 0,
      },
    ]);
    expect(serverProcessorBuildCount()).toBe(3);
  });

  it('deduplicates getPublicMeta calls within a request scope via React.cache without sharing across requests', async () => {
    vi.resetModules();
    const requestStore = new AsyncLocalStorage<Map<Function, unknown>>();
    const actualReact = await vi.importActual<typeof import('react')>('react');

    vi.doMock('react', () => ({
      ...actualReact,
      cache: <T extends (...args: any[]) => any>(fn: T): T => {
        return ((...args: any[]) => {
          const store = requestStore.getStore();
          if (!store) {
            return fn(...args);
          }
          if (!store.has(fn)) {
            store.set(fn, fn(...args));
          }
          return store.get(fn);
        }) as T;
      },
    }));

    let callSeq = 0;
    const fetchMock = vi.fn(async () => {
      callSeq += 1;
      return {
        json: async () => ({
          statusCode: 200,
          data: {
            version: `v-${callSeq}`,
            totalWordCount: 100,
            menus: [],
            tags: [],
            totalArticles: callSeq,
            meta: { siteInfo: { siteName: `Site ${callSeq}` } },
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { getPublicMeta } = await import('../api/getAllData');

    const req1Results = await requestStore.run(new Map(), () =>
      Promise.all([getPublicMeta(), getPublicMeta(), getPublicMeta()]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(req1Results[0]).toBe(req1Results[1]);
    expect(req1Results[1]).toBe(req1Results[2]);
    expect(req1Results[0].version).toBe('v-1');

    const req2Result = await requestStore.run(new Map(), () => getPublicMeta());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(req2Result.version).toBe('v-2');
  });
});
