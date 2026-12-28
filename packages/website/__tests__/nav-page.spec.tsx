// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavPageProps } from '../page-components/nav';

vi.mock('next/head', () => ({ default: () => null }));
vi.mock('../components/Layout', () => ({
  default: ({ children }: React.PropsWithChildren) => <main>{children}</main>,
}));
vi.mock('../components/AuthorCard', () => ({ default: () => null }));

const props = {
  layoutProps: {},
  authorCardProps: {},
  initialNavData: {
    categories: [
      { name: 'Design', sort: 2 },
      { name: 'Code', sort: 1 },
      { name: 'Private', hide: true },
    ],
    tools: [
      { _id: 'a', name: 'Palette', url: '/colors', categoryName: 'Design', sort: 2 },
      {
        _id: 'b',
        name: 'Editor',
        url: '/edit',
        categoryName: 'Code',
        sort: 1,
        description: 'Markdown',
        useCustomIcon: true,
        customIcon: '/custom.png',
      },
      { _id: 'c', name: 'Draft', url: '/draft', categoryName: 'Code', hide: true },
    ],
  },
} as NavPageProps;

describe('Nav directory', () => {
  let root: ReturnType<typeof createRoot>;
  let input: HTMLInputElement;

  beforeEach(async () => {
    const { default: NavPage } = await import('../page-components/nav');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() => root.render(<NavPage {...props} />));
    input = document.querySelector('input[type="search"]')!;
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows visible totals, ordered links and custom icons with a fallback', () => {
    const heading = document.querySelector('main > div > header[data-section="nav"]:first-child');
    expect(heading?.getAttribute('data-visually-hidden')).toBe('true');
    expect(heading?.querySelector('h1')?.textContent).toBeTruthy();
    expect(heading?.querySelector('svg')).toBeNull();
    expect(heading?.textContent).toBe('导航');
    expect(document.body.textContent).not.toMatch(/Draft|Private/);
    const links = Array.from(document.querySelectorAll('a[target="_blank"]'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/edit', '/colors']);
    const icon = links[0].querySelector('img')!;
    expect(icon.getAttribute('src')).toBe('/custom.png');
    expect(icon.getAttribute('loading')).toBe('lazy');
    expect(icon.getAttribute('decoding')).toBe('async');
    icon.dispatchEvent(new Event('error'));
    expect(icon.getAttribute('src')).toBe('/yly_tools_logo.png');
  });

  it('searches across categories and clears the query on category selection', () => {
    const buttons = document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    expect(buttons[1].textContent).toMatch(/Code\s*1/);
    act(() => buttons[2].click());
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/colors');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'MARK',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelectorAll('a')).toHaveLength(1);
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/edit');
    act(() => buttons[1].click());
    expect(input.value).toBe('');
  });

  it('keeps keyboard shortcuts without hijacking focused controls or composition', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const press = (key: string, options?: KeyboardEventInit) => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, ...options }),
      );
    };
    press('Tab');
    expect(document.activeElement).not.toBe(input);
    press('m');
    expect(document.activeElement).toBe(input);
    press('Enter', { isComposing: true });
    expect(open).not.toHaveBeenCalled();
    press('Enter');
    press('2', { ctrlKey: true });
    document.querySelector('button')!.focus();
    press('Enter');
    expect(open.mock.calls.map(([url]) => url)).toEqual(['/edit', '/colors']);
    press('p');
    expect(document.activeElement).toBe(input);
  });
});
