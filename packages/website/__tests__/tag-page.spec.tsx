import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultTagQuery, filterTagPage } from '../api/tagPage';

vi.mock('next/link', () => ({
  default: (props: React.ComponentProps<'a'>) => React.createElement('a', props),
}));

vi.mock('../components/Layout', () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

vi.mock('../components/AuthorCard', () => ({
  default: () => React.createElement('div', null, 'author-card'),
}));

vi.mock('../utils/getPageProps', () => ({
  getTagPageProps: vi.fn().mockResolvedValue({
    layoutProps: {
      openArticleLinksInNewWindow: 'false',
    },
    authorCardProps: {},
    initialPage: { tags: [{ name: 'Cache', articleCount: 7 }], total: 1, page: 1, totalPages: 1 },
  } as any),
}));

vi.mock('../utils/loadConfig', () => ({
  revalidate: {
    revalidate: 60,
  },
}));

describe('tag page cache shell', () => {
  it('matches wildcard characters literally at the local filtering limit', () => {
    const tags = Array.from({ length: 99 }, (_, index) => ({ name: `tag${index}` }));
    tags.push({ name: 'x_50%' });
    for (const search of ['_', '%']) {
      const result = filterTagPage(
        { tags, total: 100, page: 1, totalPages: 1 },
        { ...defaultTagQuery, search },
      );
      expect(result.tags).toEqual([{ name: 'x_50%' }]);
    }
  });

  it('filters and sorts a complete index without changing the source order', () => {
    const tags = [
      { name: 'Beta', articleCount: 4 },
      { name: 'Alpha', articleCount: 8 },
      { name: 'CSS', articleCount: 1 },
    ];
    const source = { tags, total: 3, page: 1, totalPages: 1 };
    const result = filterTagPage(source, { ...defaultTagQuery, search: 'A' });
    expect(result).toEqual({ tags: [tags[1], tags[0]], total: 2, page: 1, totalPages: 1 });
    expect(tags[0].name).toBe('Beta');
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps tag index static props free of the hot-tag fragment request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const page = await import('../page-modules/tag');
    const result = await page.getStaticProps();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      props: {
        layoutProps: {
          openArticleLinksInNewWindow: 'false',
        },
        authorCardProps: {},
        initialPage: {
          tags: [{ name: 'Cache', articleCount: 7 }],
          total: 1,
          page: 1,
          totalPages: 1,
        },
      },
      revalidate: 60,
    });
  });

  it('renders real counts and encoded links before hydration', async () => {
    const page = await import('../page-components/tag');
    const html = renderToStaticMarkup(
      React.createElement(page.default as any, {
        layoutProps: {
          openArticleLinksInNewWindow: 'false',
        },
        authorCardProps: {},
        initialPage: {
          tags: [
            { name: 'Cloudflare', articleCount: 12 },
            { name: 'Cache & CDN', articleCount: 7 },
          ],
          total: 2,
          page: 1,
          totalPages: 1,
        },
      }),
    );

    expect(html).toContain('data-section="tag"');
    expect(html).toContain('data-visually-hidden="true"');
    expect(html).toMatch(/<header[^>]*data-section="tag"[^>]*><h1[^>]*>标签<\/h1><\/header>/);
    expect(html).not.toContain('个标签');
    expect(html).toContain('Cloudflare');
    expect(html).toContain('Cache');
    expect(html).toContain('/tag/Cache%20%26%20CDN');
    expect(html).not.toContain('>#<');
    expect(html).not.toContain('data-featured');
    expect(html).toContain('>12<');
    expect(html).toContain('>7<');
  });

  it('scales tag name font sizes between 12px and 15px by article count', async () => {
    const { default: TagPageComponent } = await import('../page-components/tag');
    const tags = [
      { name: 'Low', articleCount: 1 },
      { name: 'Mid', articleCount: 25 },
      { name: 'High', articleCount: 100 },
    ];
    const html = renderToStaticMarkup(
      React.createElement(TagPageComponent, {
        layoutProps: { openArticleLinksInNewWindow: 'false' },
        authorCardProps: {},
        initialPage: { tags, total: tags.length, page: 1, totalPages: 1 },
      } as any),
    );

    const sizes = tags.map((tag) => {
      const match = html.match(new RegExp(`<a[^>]*href="/tag/${tag.name}"[^>]*>`));
      expect(match).not.toBeNull();
      const fontSize = match?.[0].match(/font-size:\s*([\d.]+)px/);
      expect(fontSize).not.toBeNull();
      const px = Number(fontSize?.[1]);
      expect(px).toBeGreaterThanOrEqual(12);
      expect(px).toBeLessThanOrEqual(15);
      return px;
    });

    expect(sizes[0]).toBe(12);
    expect(sizes[2]).toBe(15);
    expect(sizes[0]).toBeLessThan(sizes[1]);
    expect(sizes[1]).toBeLessThan(sizes[2]);
  });
});
