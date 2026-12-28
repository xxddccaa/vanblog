import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { LinkPageProps } from '../page-components/link';
import type { MomentPageProps } from '../page-components/moment';

vi.mock('../components/Layout', () => ({
  default: ({ children }: React.PropsWithChildren) => <main>{children}</main>,
}));
vi.mock('../components/AuthorCard', () => ({ default: () => null }));
vi.mock('../components/Comments', () => ({
  default: ({ target }: { target: string }) => <aside>{target}</aside>,
}));
vi.mock('../components/RenderedMarkdown', () => ({
  default: ({ html }: { html: string }) => <div>{html}</div>,
}));
vi.mock('../api/getMoments', () => ({ getMoments: vi.fn(), createMoment: vi.fn() }));

const linkProps = {
  layoutProps: {},
  authorCardProps: {},
  siteUrl: 'https://blog.example.org',
  initialRenderedHtml: 'VANBLOG_SITE_ORIGIN',
  links: [],
} as LinkPageProps;
const momentProps = { initialMoments: [], initialTotal: 0, authorCardProps: {} } as MomentPageProps;

describe('App Router link and moment pages', () => {
  it('keeps the image picker transparent and themed even when disabled', async () => {
    const { default: ImageUpload } = await import('../components/ImageUpload');
    for (const disabled of [false, true]) {
      const html = renderToStaticMarkup(<ImageUpload disabled={disabled} onImageInsert={vi.fn()} />);
      expect(html).toContain('bg-transparent');
      expect(html).toContain('text-vb-ink-secondary');
      expect(html).toContain('peer-focus-visible:');
      expect(html.includes('disabled=""')).toBe(disabled);
    }
  });

  let LinkPage: typeof import('../page-components/link').default;
  let MomentPage: typeof import('../page-components/moment').default;

  beforeAll(async () => {
    LinkPage = (await import('../page-components/link')).default;
    MomentPage = (await import('../page-components/moment')).default;
  });

  it('shows linked sites with the real count and a fallback for missing details', () => {
    const link = {
      name: 'Atlas',
      url: 'https://atlas.example.org',
      logo: '',
      desc: '',
      updatedAt: '',
    };
    const html = renderToStaticMarkup(<LinkPage {...linkProps} links={[link]} />);
    expect(html).toMatch(/^<main><div[^>]*><header[^>]*data-section="link"/);
    expect(html).toContain('data-visually-hidden="true"');
    expect(html.split('</header>')[0]).not.toContain('个站点');
    expect(html).toContain(`href="${link.url}"`);
    expect(html).toContain('>Atlas<');
    expect(html).toContain('>atlas.example.org<');
    expect(html).not.toContain('<img');
  });

  it('uses the supplied logo and description when present', () => {
    const link = {
      name: 'Atlas',
      url: 'https://atlas.example.org',
      logo: '/atlas.svg',
      desc: 'Field notes',
      updatedAt: '',
    };
    const html = renderToStaticMarkup(<LinkPage {...linkProps} links={[link]} />);
    expect(html).toContain('src="/atlas.svg"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('>Field notes<');
  });

  it('retains application details and comments when there are no sites', () => {
    const html = renderToStaticMarkup(<LinkPage {...linkProps} />);
    expect(html).toContain('role="status"');
    expect(html).toContain(linkProps.siteUrl);
    expect(html).toContain('page:link');
  });

  it('uses the full total and timestamps the loaded entries', () => {
    const createdAt = '2026-01-01T12:00:00.000Z';
    const moment = {
      id: 8,
      createdAt,
      updatedAt: createdAt,
      content: 'Note',
      initialRenderedHtml: 'Note',
    };
    const html = renderToStaticMarkup(
      <MomentPage {...momentProps} initialMoments={[moment]} initialTotal={23} />,
    );
    expect(html).toMatch(/^<main><div[^>]*><header[^>]*data-section="moment"/);
    expect(html).toContain('data-visually-hidden="true"');
    expect(html.split('</header>')[0]).not.toContain('条动态');
    expect(html).toContain(`<time dateTime="${createdAt}"`);
    expect(html).toContain('Note');
    expect(html).toContain('<button');
  });

  it('renders an empty status without a timeline or paging button', () => {
    const html = renderToStaticMarkup(<MomentPage {...momentProps} />);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('<time');
    expect(html).not.toContain('<button');
  });
});
