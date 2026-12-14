// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import postcss from 'postcss';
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

let container: HTMLDivElement;
let root: Root;

const mockDocumentClientWidth = (getter: () => number) => {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    get: getter,
  });
};

beforeEach(() => {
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
  delete (document.documentElement as unknown as Record<string, unknown>).clientWidth;
  document.body.style.overflow = '';
  document.body.style.paddingRight = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SearchCard scroll lock and horizontal jolt prevention', () => {
  it('reserves scrollbar gutter on html and marks overlay containers overscroll-contain', async () => {
    const globalsCss = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');
    let htmlScrollbarGutter: string | undefined;
    postcss.parse(globalsCss).walkRules((rule) => {
      if (rule.selector === 'html') {
        rule.walkDecls('scrollbar-gutter', (decl) => {
          htmlScrollbarGutter = decl.value;
        });
      }
    });
    expect(htmlScrollbarGutter).toBe('stable');

    const { default: SearchCard } = await import('../components/SearchCard');
    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    const backdrop = container.firstElementChild as HTMLElement;
    const resultsScroll = backdrop.querySelector('.overscroll-contain') as HTMLElement;
    expect(backdrop.className).toContain('overscroll-contain');
    expect(resultsScroll).toBeTruthy();
  });

  it('skips paddingRight compensation when documentElement.clientWidth stays unchanged', async () => {
    const { default: SearchCard } = await import('../components/SearchCard');
    mockDocumentClientWidth(() => 1280);

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('');

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: false,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.paddingRight).toBe('');
  });

  it('adds exact 15px paddingRight compensation when clientWidth shifts and restores styles on close and unmount', async () => {
    const { default: SearchCard } = await import('../components/SearchCard');
    document.body.style.overflow = 'auto';
    document.body.style.paddingRight = '4px';

    mockDocumentClientWidth(() => (document.body.style.overflow === 'hidden' ? 1280 : 1265));

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('19px');

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: false,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.paddingRight).toBe('4px');

    document.body.style.overflow = '';
    document.body.style.paddingRight = '';

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('15px');

    await act(async () => {
      root.unmount();
    });

    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.paddingRight).toBe('');
  });

  it('calls focus with preventScroll true when visible', async () => {
    const { default: SearchCard } = await import('../components/SearchCard');
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    await act(async () => {
      root.render(
        React.createElement(SearchCard, {
          visible: true,
          setVisible: vi.fn(),
          openArticleLinksInNewWindow: false,
        }),
      );
    });

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    const card = (container.firstElementChild as HTMLElement).firstElementChild as HTMLElement;
    await act(async () => {
      card.dispatchEvent(new Event('transitionend', { bubbles: true }));
    });

    expect(focusSpy).toHaveBeenCalledTimes(2);
    expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true });
  });
});
