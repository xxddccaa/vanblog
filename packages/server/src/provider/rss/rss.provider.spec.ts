import fs from 'fs';
import { Feed } from 'feed';
import { config } from 'src/config';
import { RSS_HTML_ARTICLE_NOTICE, RSS_PROTECTED_CONTENT, RssProvider } from './rss.provider';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { defaultPublicMaskSetting } from 'src/utils/publicMask';

jest.mock('fs');
jest.mock('feed', () => {
  return {
    Feed: jest.fn().mockImplementation(() => ({
      addItem: jest.fn(),
      json1: jest.fn(() => '{"version":"https://jsonfeed.org/version/1.1"}'),
      rss2: jest.fn(() => '<rss />'),
      atom1: jest.fn(() => '<feed />'),
    })),
  };
});

describe('RssProvider', () => {
  const mockedFs = fs as jest.Mocked<typeof fs>;
  const FeedMock = Feed as jest.MockedClass<typeof Feed>;
  const originalStaticPath = config.staticPath;

  beforeEach(() => {
    jest.clearAllMocks();
    config.staticPath = '/tmp/vanblog-static';
    mockedFs.mkdirSync.mockImplementation(() => undefined as any);
    mockedFs.writeFileSync.mockImplementation(() => undefined as any);
  });

  afterAll(() => {
    config.staticPath = originalStaticPath;
  });

  const createProvider = (
    articles?: any[],
    publicMaskProvider?: any,
    commentSetting: any = { notify: { ownerEmail: 'author@example.com' } },
  ) => {
    const articleProvider = {
      getByOption: jest.fn().mockResolvedValue({
        articles: articles || [
          {
            id: 7,
            title: 'Edge Cache Post',
            pathname: 'edge-cache-post',
            category: 'Caching',
            content: 'post body',
            private: false,
            createdAt: '2026-04-10T00:00:00.000Z',
            updatedAt: '2026-04-11T00:00:00.000Z',
          },
        ],
        total: 1,
      }),
    };
    const markdownProvider = {
      renderMarkdown: jest.fn((value: string) => `<p>${value}</p>`),
      getDescription: jest.fn((value: string) => value.slice(0, 20)),
    };
    const provider = new RssProvider(
      articleProvider as any,
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: 'https://blog.example.com',
            siteName: 'VanBlog',
            siteDesc: 'Cache first',
            author: 'Author',
          },
        }),
      } as any,
      {
        getCommentSetting: jest.fn().mockResolvedValue(commentSetting),
      } as any,
      markdownProvider as any,
      publicMaskProvider,
    );
    return { provider, articleProvider, markdownProvider };
  };

  it('reads articles through the public list query so private categories are honored', async () => {
    const { provider, articleProvider, markdownProvider } = createProvider([
      {
        id: 9,
        title: 'Locked By Category',
        pathname: 'locked-by-category',
        category: 'Secret',
        content: undefined,
        private: true,
        createdAt: '2026-04-10T00:00:00.000Z',
      },
    ]);

    await provider.generateRssFeedFn('test');

    expect(articleProvider.getByOption).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: -1, regMatch: false }),
      true,
    );
    // Both the body and the description are rendered; neither may expose the
    // real content of a protected article.
    const renderedSources = markdownProvider.renderMarkdown.mock.calls.map((call) => call[0]);
    expect(new Set(renderedSources)).toEqual(new Set([RSS_PROTECTED_CONTENT]));
  });

  it('masks article Markdown and links before rendering the feed', async () => {
    const publicMaskProvider = new PublicMaskProvider({
      getSetting: jest.fn().mockResolvedValue({
        value: {
          ...defaultPublicMaskSetting,
          enabled: true,
          replacements: {
            custom: 'X-CUSTOM-X',
            secret: 'X-SECRET-X',
            email: 'X-EMAIL-X',
            ip: 'X-IP-X',
          },
          rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'acmecore' }],
        },
      }),
    } as any);
    const { provider, markdownProvider } = createProvider(
      [
        {
          id: 12,
          title: 'acmecore notes',
          pathname: 'acmecore-notes',
          category: 'acmecore-lab',
          content: 'deploy to acmecore',
          createdAt: '2026-04-10T00:00:00.000Z',
        },
      ],
      publicMaskProvider,
    );

    await provider.generateRssFeedFn('test');

    expect(markdownProvider.renderMarkdown).toHaveBeenCalledWith('deploy to X-CUSTOM-X');
    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    const item = feedInstance.addItem.mock.calls[0][0];
    expect(item.title).toBe('X-CUSTOM-X notes');
    expect(item.link).toBe('https://blog.example.com/post/12');
    expect(JSON.stringify(item).toLowerCase()).not.toContain('acmecore');
  });

  it('publishes feed self links on the root aliases instead of the internal /rss prefix', async () => {
    const { provider } = createProvider();

    await provider.generateRssFeedFn('test');

    expect(FeedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        language: 'zh-cn',
        author: expect.objectContaining({ link: 'https://blog.example.com/' }),
        feedLinks: {
          rss2: 'https://blog.example.com/feed.xml',
          atom: 'https://blog.example.com/atom.xml',
          json: 'https://blog.example.com/feed.json',
        },
      }),
    );
  });

  it('sets date from updatedAt, published from createdAt, cleans language/author.link, and encodes URLs without double slashes', async () => {
    const { provider } = createProvider([
      {
        id: 18,
        title: 'Special Path Post',
        pathname: 'a b/100%?',
        category: 'System Design? 100%',
        content: 'hello',
        private: false,
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-15T12:30:00.000Z',
      },
    ]);

    await provider.generateRssFeedFn('test');

    expect(FeedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        language: 'zh-cn',
        author: expect.objectContaining({
          link: 'https://blog.example.com/',
        }),
        feedLinks: {
          rss2: 'https://blog.example.com/feed.xml',
          atom: 'https://blog.example.com/atom.xml',
          json: 'https://blog.example.com/feed.json',
        },
      }),
    );

    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    const item = feedInstance.addItem.mock.calls[0][0];
    expect(item.date).toEqual(new Date('2026-04-15T12:30:00.000Z'));
    expect(item.published).toEqual(new Date('2026-04-01T00:00:00.000Z'));
    expect(item.link).toBe('https://blog.example.com/post/a%20b/100%25%3F');
    expect(item.category).toEqual([
      {
        name: 'System Design? 100%',
        domain: 'https://blog.example.com/category/System%20Design%3F%20100%25',
      },
    ]);
    expect(item.content).toContain('href="https://blog.example.com/markdown.css"');
  });

  it('normalizes subpath baseUrl without trailing slash when composing feed and article links', async () => {
    const articleProvider = {
      getByOption: jest.fn().mockResolvedValue({
        articles: [
          {
            id: 5,
            title: 'Subpath Post',
            pathname: 'hello',
            category: 'Notes',
            content: 'body',
            private: false,
            createdAt: '2026-04-01T00:00:00.000Z',
          },
        ],
        total: 1,
      }),
    };
    const provider = new RssProvider(
      articleProvider as any,
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: '  example.com/blog  ',
            siteName: 'VanBlog',
            siteDesc: 'Subpath',
            author: 'Author',
          },
        }),
      } as any,
      { getCommentSetting: jest.fn().mockResolvedValue({}) } as any,
      {
        renderMarkdown: jest.fn((value: string) => `<p>${value}</p>`),
        getDescription: jest.fn((value: string) => value),
      } as any,
    );

    await provider.generateRssFeedFn('test');

    expect(FeedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        author: expect.objectContaining({ link: 'https://example.com/blog' }),
        feedLinks: {
          rss2: 'https://example.com/blog/feed.xml',
          atom: 'https://example.com/blog/atom.xml',
          json: 'https://example.com/blog/feed.json',
        },
      }),
    );
    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    const item = feedInstance.addItem.mock.calls[0][0];
    expect(item.link).toBe('https://example.com/blog/post/hello');
    expect(item.category[0].domain).toBe('https://example.com/blog/category/Notes');
    expect(item.content).toContain('href="https://example.com/blog/markdown.css"');
  });

  it('uses the comment owner email as the feed author email', async () => {
    const { provider } = createProvider();

    await provider.generateRssFeedFn('test');

    expect(FeedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        author: expect.objectContaining({ name: 'Author', email: 'author@example.com' }),
      }),
    );
  });

  it('falls back to the EMAIL env var when no comment owner email is set', async () => {
    const previousEmail = process.env.EMAIL;
    process.env.EMAIL = 'env-owner@example.com';
    try {
      const { provider } = createProvider(undefined, undefined, {
        notify: { ownerEmail: '' },
      });

      await provider.generateRssFeedFn('test');

      expect(FeedMock).toHaveBeenCalledWith(
        expect.objectContaining({
          author: expect.objectContaining({ email: 'env-owner@example.com' }),
        }),
      );
    } finally {
      if (previousEmail === undefined) delete process.env.EMAIL;
      else process.env.EMAIL = previousEmail;
    }
  });

  it('writes rss, json feed, and atom artifacts into the static rss directory', async () => {
    const { provider } = createProvider();

    await provider.generateRssFeedFn('test');

    expect(mockedFs.mkdirSync).toHaveBeenCalledWith('/tmp/vanblog-static/rss', { recursive: true });
    for (const name of ['feed.json', 'feed.xml', 'atom.xml']) {
      expect(mockedFs.renameSync).toHaveBeenCalledWith(
        expect.stringContaining(`/tmp/vanblog-static/rss/.${name}.`),
        `/tmp/vanblog-static/rss/${name}`,
      );
    }
  });

  it('emits static placeholder instead of raw HTML/scripts for public single-file HTML posts', async () => {
    const { provider, markdownProvider } = createProvider([
      {
        id: 31,
        title: 'Interactive Particle Lab',
        pathname: 'particle-lab',
        category: 'Visual',
        contentFormat: 'html',
        content:
          '<!doctype html><html><body><div id="secret-dom">RawHtmlCanvas</div><script>window.__rssLeak="secret";</script></body></html>',
        private: false,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    ]);

    await provider.generateRssFeedFn('test');

    expect(markdownProvider.renderMarkdown).not.toHaveBeenCalled();
    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    const item = feedInstance.addItem.mock.calls[0][0];
    expect(item.description).toBe(RSS_HTML_ARTICLE_NOTICE);
    expect(item.content).toContain(RSS_HTML_ARTICLE_NOTICE);
    expect(item.content).not.toContain('RawHtmlCanvas');
    expect(item.content).not.toContain('__rssLeak');
    expect(item.content).not.toContain('<script');
  });

  it('keeps private single-file HTML posts on protected notice without exposing HTML notice or source', async () => {
    const { provider, markdownProvider } = createProvider([
      {
        id: 32,
        title: 'Private HTML Experiment',
        pathname: 'private-html-exp',
        category: 'Secret',
        contentFormat: 'html',
        content: undefined,
        private: true,
        createdAt: '2026-12-10T00:00:00.000Z',
      },
    ]);

    await provider.generateRssFeedFn('test');

    const renderedSources = markdownProvider.renderMarkdown.mock.calls.map((call) => call[0]);
    expect(new Set(renderedSources)).toEqual(new Set([RSS_PROTECTED_CONTENT]));
    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    const item = feedInstance.addItem.mock.calls[0][0];
    expect(item.content).not.toContain(RSS_HTML_ARTICLE_NOTICE);
  });

  it('strips html-preview fences and preserves contentFormat even when publicMask matches "html"', async () => {
    const publicMaskProvider = new PublicMaskProvider({
      getSetting: jest.fn().mockResolvedValue({
        value: {
          ...defaultPublicMaskSetting,
          enabled: true,
          replacements: {
            custom: 'MASKED_TERM',
            secret: 'X-SECRET-X',
            email: 'X-EMAIL-X',
            ip: 'X-IP-X',
          },
          rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'html' }],
        },
      }),
    } as any);
    const { provider, markdownProvider } = createProvider(
      [
        {
          id: 41,
          title: 'Single Page html Canvas',
          pathname: 'single-page-canvas',
          category: 'Visual',
          contentFormat: 'html',
          content: '<script>const leak = "rss_raw_html";</script>',
          private: false,
          createdAt: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 42,
          title: 'Markdown With Preview Card',
          pathname: 'md-preview-card',
          category: 'Visual',
          contentFormat: 'markdown',
          content: [
            'Intro with html text.',
            '',
            '```html-preview title="Interactive html Box"',
            '<script>const previewLeak = "secret_preview_js";</script>',
            '```',
          ].join('\n'),
          private: false,
          createdAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      publicMaskProvider,
    );

    await provider.generateRssFeedFn('test');

    const renderedAll = markdownProvider.renderMarkdown.mock.calls.map((c) => c[0]).join('\n');
    expect(renderedAll).toContain('MASKED_TERM');
    expect(renderedAll).not.toContain('secret_preview_js');
    expect(renderedAll).not.toContain('rss_raw_html');
    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    expect(feedInstance.addItem).toHaveBeenCalledTimes(2);
    expect(feedInstance.addItem.mock.calls[0][0].description).toBe(RSS_HTML_ARTICLE_NOTICE);
  });

  it('calls unref on its debounce timer and clears pending work on destroy', async () => {
    const originalSetTimeout = global.setTimeout;
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const unrefFirst = jest.fn();
    const unrefSecond = jest.fn();
    const firstTimer = { unref: unrefFirst } as unknown as NodeJS.Timeout;
    const secondTimer = { unref: unrefSecond } as unknown as NodeJS.Timeout;
    let callCount = 0;
    global.setTimeout = jest.fn(() => {
      callCount += 1;
      return callCount === 1 ? firstTimer : secondTimer;
    }) as any;

    try {
      const { provider } = createProvider();
      const generateSpy = jest.spyOn(provider, 'generateRssFeedFn').mockResolvedValue(undefined);

      await provider.generateRssFeed('first', 1000);
      await provider.generateRssFeed('second', 1000);

      expect(unrefFirst).toHaveBeenCalledTimes(1);
      expect(unrefSecond).toHaveBeenCalledTimes(1);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(firstTimer);
      expect(provider.timer).toBe(secondTimer);

      provider.onModuleDestroy();

      expect(clearTimeoutSpy).toHaveBeenCalledWith(secondTimer);
      expect(provider.timer).toBeNull();
      expect(generateSpy).not.toHaveBeenCalled();

      provider.onModuleDestroy();
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);
    } finally {
      global.setTimeout = originalSetTimeout;
      clearTimeoutSpy.mockRestore();
    }
  });

  it('skips articles whose createdAt and updatedAt are both invalid dates', async () => {
    const { provider } = createProvider([
      {
        id: 101,
        title: 'Bad Date Post',
        pathname: 'bad-date',
        category: 'Notes',
        content: 'body',
        createdAt: 'not-a-date',
        updatedAt: 'also-invalid',
      },
      {
        id: 102,
        title: 'Fallback Date Post',
        pathname: 'fallback-date',
        category: 'Notes',
        content: 'body',
        createdAt: 'not-a-date',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
    ]);

    await provider.generateRssFeedFn('bad-date-test');

    const feedInstance = FeedMock.mock.results.at(-1)!.value;
    expect(feedInstance.addItem).toHaveBeenCalledTimes(1);
    const added = feedInstance.addItem.mock.calls[0][0];
    expect(added.title).toBe('Fallback Date Post');
    expect(Number.isFinite(added.published.getTime())).toBe(true);
    expect(Number.isFinite(added.date.getTime())).toBe(true);
  });
});
