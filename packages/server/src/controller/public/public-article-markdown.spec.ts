import { HttpException, HttpStatus } from '@nestjs/common';
import { PublicArticlesHandler } from './public-articles.handler';
import { PublicControllerSupport } from './public.controller.helpers';

describe('PublicArticlesHandler.getArticleMarkdown', () => {
  const createHandler = (overrides: Record<string, any> = {}) => {
    const articleProvider = {
      getPublicArticleByIdOrPathname: jest.fn(),
      ...(overrides.articleProvider || {}),
    };
    const metaProvider = {
      getSiteInfo: jest.fn().mockResolvedValue({ baseUrl: 'https://blog.example.com/' }),
      ...(overrides.metaProvider || {}),
    };
    const publicMaskProvider = overrides.publicMaskProvider;
    const support = new PublicControllerSupport({
      articleProvider,
      metaProvider,
      publicMaskProvider,
      logger: { warn: jest.fn(), log: jest.fn(), error: jest.fn() },
    } as any);
    return {
      handler: new PublicArticlesHandler(support),
      articleProvider,
      metaProvider,
    };
  };

  it('returns text/markdown with YAML frontmatter and strips <!-- more --> for public Markdown articles', async () => {
    const { handler, articleProvider } = createHandler();
    articleProvider.getPublicArticleByIdOrPathname.mockResolvedValue({
      id: 42,
      pathname: 'hello-world',
      title: 'Hello World',
      summary: 'Short intro',
      content: 'Lead paragraph\n<!-- more -->\nFull body text.',
      contentFormat: 'markdown',
      categories: ['Tech'],
      tags: ['TypeScript', 'NestJS'],
      createdAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-02T12:00:00.000Z',
      private: false,
      hidden: false,
      publicDiscoverable: true,
    });

    const headers: Record<string, string> = {};
    const res = {
      getHeader: jest.fn((key: string) => headers[key.toLowerCase()]),
      setHeader: jest.fn((key: string, value: string) => {
        headers[key.toLowerCase()] = value;
      }),
    } as any;

    const output = await handler.getArticleMarkdown('hello-world', res);
    expect(headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(headers['cache-control']).toContain('must-revalidate');

    const authHeaders: Record<string, string> = { 'cache-control': 'private, no-store' };
    const authRes = {
      getHeader: jest.fn((key: string) => authHeaders[key.toLowerCase()]),
      setHeader: jest.fn((key: string, value: string) => {
        authHeaders[key.toLowerCase()] = value;
      }),
    } as any;
    await handler.getArticleMarkdown('hello-world', authRes);
    expect(authHeaders['cache-control']).toBe('private, no-store');
    expect(authHeaders['cdn-cache-control']).toBeUndefined();
    expect(output).toContain('title: "Hello World"');
    expect(output).toContain('url: "https://blog.example.com/post/hello-world"');
    expect(output).toContain('categories: ["Tech"]');
    expect(output).toContain('tags: ["TypeScript", "NestJS"]');
    expect(output).toContain('summary: "Short intro"');
    expect(output).toContain('# Hello World');
    expect(output).toContain('Lead paragraph');
    expect(output).toContain('Full body text.');
    expect(output).not.toContain('<!-- more -->');
  });

  it('returns 404 for private, hidden, non-discoverable, or HTML articles', async () => {
    const cases = [
      { id: 1, title: 'Secret', content: 'x', private: true },
      { id: 2, title: 'Hidden', content: 'x', hidden: true },
      { id: 3, title: 'Unlisted', content: 'x', publicDiscoverable: false },
      { id: 4, title: 'Interactive', content: '<p>hi</p>', contentFormat: 'html' },
    ];

    for (const article of cases) {
      const { handler, articleProvider } = createHandler();
      articleProvider.getPublicArticleByIdOrPathname.mockResolvedValue(article);
      await expect(handler.getArticleMarkdown(String(article.id))).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
    }
  });

  it('applies publicMaskProvider and fails closed when mask loading throws', async () => {
    const { handler, articleProvider } = createHandler({
      publicMaskProvider: {
        getMasker: jest.fn().mockResolvedValue({
          active: true,
          mask: (text: string) => text.replace(/SecretCorp/g, '[MASKED]'),
        }),
        toPublicArticlePath: jest.fn().mockReturnValue('masked-path'),
      },
    });
    articleProvider.getPublicArticleByIdOrPathname.mockResolvedValue({
      id: 7,
      pathname: 'secretcorp-notes',
      title: 'SecretCorp Architecture',
      summary: 'Notes on SecretCorp',
      content: 'Inside SecretCorp systems.',
      contentFormat: 'markdown',
      categories: ['SecretCorp'],
      tags: ['SecretCorp'],
      private: false,
      hidden: false,
    });

    const output = await handler.getArticleMarkdown('7');
    expect(output).not.toContain('SecretCorp');
    expect(output).toContain('[MASKED]');
    expect(output).toContain('https://blog.example.com/post/masked-path');

    const failing = createHandler({
      publicMaskProvider: {
        getMasker: jest.fn().mockRejectedValue(new Error('DB down')),
        toPublicArticlePath: jest.fn(),
      },
    });
    failing.articleProvider.getPublicArticleByIdOrPathname.mockResolvedValue({
      id: 8,
      title: 'Public Post',
      content: 'Hello',
      contentFormat: 'markdown',
    });

    await expect(failing.handler.getArticleMarkdown('8')).rejects.toBeInstanceOf(HttpException);
  });
});
