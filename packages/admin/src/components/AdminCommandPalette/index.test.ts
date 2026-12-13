import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const historyPushMock = vi.fn();

vi.mock('@umijs/max', () => ({
  history: {
    push: (...args: unknown[]) => historyPushMock(...args),
  },
}));

import AdminCommandPalette, {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
} from './index';

describe('AdminCommandPalette helpers', () => {
  afterEach(() => {
    cleanup();
    historyPushMock.mockReset();
  });

  it('filters routes by admin and super-admin permissions', () => {
    const collaboratorItems = buildCommandPaletteItems({
      isAdmin: false,
      isSuperAdmin: false,
      theme: 'light',
    });
    expect(collaboratorItems.some((item) => item.id === 'nav-article')).toBe(true);
    expect(collaboratorItems.some((item) => item.id === 'nav-site-setting')).toBe(false);
    expect(collaboratorItems.some((item) => item.id === 'nav-site-comment')).toBe(false);

    const adminItems = buildCommandPaletteItems({
      isAdmin: true,
      isSuperAdmin: false,
      theme: 'dark',
    });
    expect(adminItems.some((item) => item.id === 'nav-site-setting')).toBe(true);
    expect(adminItems.some((item) => item.id === 'nav-site-comment')).toBe(false);

    const superItems = buildCommandPaletteItems({
      isAdmin: true,
      isSuperAdmin: true,
      theme: 'dark',
    });
    expect(superItems.some((item) => item.id === 'nav-site-comment')).toBe(true);
  });

  it('matches items by Chinese label, path, and pinyin', () => {
    const items = buildCommandPaletteItems({
      isAdmin: true,
      isSuperAdmin: true,
      theme: 'light',
    });

    expect(filterCommandPaletteItems(items, '系统').map((i) => i.id)).toContain('nav-site-setting');
    expect(filterCommandPaletteItems(items, '/site/comment').map((i) => i.id)).toContain(
      'nav-site-comment',
    );
    expect(filterCommandPaletteItems(items, 'wzgl').map((i) => i.id)).toContain('nav-article');
  });

  it('ignores ArrowDown and Enter while IME composition is active', () => {
    const onClose = vi.fn();
    render(
      React.createElement(AdminCommandPalette, {
        open: true,
        onClose,
        onToggleOpen: vi.fn(),
        onToggleTheme: vi.fn(),
        isAdmin: true,
        isSuperAdmin: true,
        theme: 'light',
      }),
    );

    const input = document.body.querySelector('.admin-command-palette-input input') as HTMLInputElement;
    expect(input).toBeTruthy();

    const arrowEvent = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    input.dispatchEvent(arrowEvent);
    expect(arrowEvent.defaultPrevented).toBe(false);

    const enterComposing = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    input.dispatchEvent(enterComposing);
    expect(enterComposing.defaultPrevented).toBe(false);
    expect(historyPushMock).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const enterKey229 = new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enterKey229);
    expect(enterKey229.defaultPrevented).toBe(false);
    expect(historyPushMock).not.toHaveBeenCalled();
  });

  it('scrolls the active option into view and tracks aria-activedescendant on ArrowDown', async () => {
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewMock,
    });

    render(
      React.createElement(AdminCommandPalette, {
        open: true,
        onClose: vi.fn(),
        onToggleOpen: vi.fn(),
        onToggleTheme: vi.fn(),
        isAdmin: true,
        isSuperAdmin: true,
        theme: 'light',
      }),
    );

    const input = document.body.querySelector('.admin-command-palette-input input') as HTMLInputElement;
    expect(input.getAttribute('aria-activedescendant')).toBe('admin-command-palette-option-nav-article');

    fireEvent.keyDown(input, { key: 'ArrowDown' });

    await waitFor(() => {
      expect(input.getAttribute('aria-activedescendant')).toBe('admin-command-palette-option-nav-draft');
    });
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('exposes admin style workbench route and invokes onSelectPreset for quick style switches', async () => {
    const onSelectPreset = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(AdminCommandPalette, {
        open: true,
        onClose,
        onToggleOpen: vi.fn(),
        onToggleTheme: vi.fn(),
        onSelectPreset,
        isAdmin: true,
        isSuperAdmin: true,
        theme: 'light',
      }),
    );

    const items = buildCommandPaletteItems({
      isAdmin: true,
      isSuperAdmin: true,
      theme: 'light',
    });
    expect(items.some((i) => i.id === 'nav-admin-style')).toBe(true);
    expect(items.some((i) => i.id === 'action-admin-preset-linear-graphite')).toBe(true);

    const presetBtn = document.body.querySelector(
      '#admin-command-palette-option-action-admin-preset-linear-graphite',
    ) as HTMLButtonElement;
    expect(presetBtn).toBeTruthy();
    fireEvent.click(presetBtn);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectPreset).toHaveBeenCalledWith('linear-graphite');
  });
});
