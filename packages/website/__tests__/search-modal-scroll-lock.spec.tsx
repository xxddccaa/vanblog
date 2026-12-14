// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import postcss from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBodyScrollLocks } from '../utils/bodyScrollLock';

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

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('react-burger-menu', () => ({
  slide: ({
    children,
    isOpen,
    onStateChange,
  }: {
    children: React.ReactNode;
    isOpen: boolean;
    onStateChange?: (state: { isOpen: boolean }) => void;
  }) =>
    React.createElement(
      'div',
      { 'data-testid': 'mock-burger-menu', 'data-open': String(isOpen) },
      React.createElement('button', {
        type: 'button',
        'data-testid': 'mock-burger-close',
        onClick: () => onStateChange?.({ isOpen: false }),
      }),
      children,
    ),
}));

let container: HTMLDivElement;
let root: Root;

const mockDocumentClientWidth = (getter: () => number) => {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    get: getter,
  });
};

const mockBodyClientWidth = (getter: () => number) => {
  Object.defineProperty(document.body, 'clientWidth', {
    configurable: true,
    get: getter,
  });
};

const mockBodyRectWidth = (getter: () => number) => {
  vi.spyOn(document.body, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: getter(),
        height: 0,
        top: 0,
        left: 0,
        right: getter(),
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );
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
  resetBodyScrollLocks();
  delete (document.documentElement as unknown as Record<string, unknown>).clientWidth;
  delete (document.body as unknown as Record<string, unknown>).clientWidth;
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

  it('skips paddingRight compensation in Chromium when documentElement.clientWidth jumps under scrollbar-gutter: stable while body width stays constant', async () => {
    const { default: SearchCard } = await import('../components/SearchCard');
    mockDocumentClientWidth(() => (document.body.style.overflow === 'hidden' ? 1440 : 1428));
    mockBodyClientWidth(() => 1428);
    mockBodyRectWidth(() => 1428);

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

  it('adds exact 15px paddingRight compensation when body layout width shifts and restores styles on close and unmount', async () => {
    const { default: SearchCard } = await import('../components/SearchCard');
    document.body.style.overflow = 'auto';
    document.body.style.paddingRight = '4px';

    mockBodyRectWidth(() => (document.body.style.overflow === 'hidden' ? 1280 : 1265));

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
    mockBodyRectWidth(() => 0);
    mockBodyClientWidth(() => (document.body.style.overflow === 'hidden' ? 1280 : 1265));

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

  it('keeps body locked across overlapping NavBarMobile and SearchCard open/close transitions and restores styles when both close', async () => {
    const [{ default: SearchCard }, { default: NavBarMobile }] = await Promise.all([
      import('../components/SearchCard'),
      import('../components/NavBarMobile'),
    ]);

    document.body.style.overflow = 'auto';
    document.body.style.paddingRight = '4px';
    mockBodyRectWidth(() => (document.body.style.overflow === 'hidden' ? 1280 : 1265));

    const renderBoth = async (navOpen: boolean, searchVisible: boolean) => {
      await act(async () => {
        root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(NavBarMobile, {
              isOpen: navOpen,
              setIsOpen: vi.fn(),
              showFriends: 'false',
              showAdminButton: 'false',
              menus: [],
            }),
            React.createElement(SearchCard, {
              visible: searchVisible,
              setVisible: vi.fn(),
              openArticleLinksInNewWindow: false,
            }),
          ),
        );
      });
    };

    await renderBoth(true, false);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('19px');

    await renderBoth(true, true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('19px');

    // Closing NavBarMobile while SearchCard stays visible must keep the lock intact.
    await renderBoth(false, true);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('19px');

    // Closing SearchCard as the final overlay restores original styles.
    await renderBoth(false, false);
    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.paddingRight).toBe('4px');

    // Verify reverse close order too: open Search -> open Nav -> close Search -> close Nav.
    await renderBoth(false, true);
    expect(document.body.style.overflow).toBe('hidden');
    await renderBoth(true, true);
    expect(document.body.style.overflow).toBe('hidden');
    await renderBoth(true, false);
    expect(document.body.style.overflow).toBe('hidden');
    await renderBoth(false, false);
    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.paddingRight).toBe('4px');
  });
});
