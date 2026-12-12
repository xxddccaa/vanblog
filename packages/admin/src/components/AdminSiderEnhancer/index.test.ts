import { describe, expect, it } from 'vitest';

import { resolveActiveIndicatorRect } from './index';

const mockRect = (el: HTMLElement, top: number, height: number, width = 180) => {
  el.getBoundingClientRect = () =>
    ({
      top,
      bottom: top + height,
      height,
      width,
      left: 0,
      right: width,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
};

describe('resolveActiveIndicatorRect', () => {
  it('measures visible selected leaf menu item relative to menu root scroll', () => {
    const menuRoot = document.createElement('ul');
    mockRect(menuRoot, 64, 420);
    Object.defineProperty(menuRoot, 'scrollTop', { value: 20, configurable: true });

    const leaf = document.createElement('li');
    leaf.className = 'ant-menu-item ant-menu-item-selected';
    mockRect(leaf, 148, 40);
    menuRoot.appendChild(leaf);

    expect(resolveActiveIndicatorRect(menuRoot)).toEqual({
      top: 104,
      height: 40,
    });
  });

  it('falls back to closed submenu title when active child item is hidden', () => {
    const menuRoot = document.createElement('ul');
    mockRect(menuRoot, 60, 400);

    const submenu = document.createElement('li');
    submenu.className = 'ant-menu-submenu ant-menu-submenu-selected';

    const title = document.createElement('div');
    title.className = 'ant-menu-submenu-title';
    mockRect(title, 260, 42);

    const hiddenSub = document.createElement('ul');
    hiddenSub.className = 'ant-menu-sub ant-menu-hidden';
    hiddenSub.style.display = 'none';
    const hiddenLeaf = document.createElement('li');
    hiddenLeaf.className = 'ant-menu-item ant-menu-item-selected';
    mockRect(hiddenLeaf, 0, 0, 0);

    hiddenSub.appendChild(hiddenLeaf);
    submenu.appendChild(title);
    submenu.appendChild(hiddenSub);
    menuRoot.appendChild(submenu);

    expect(resolveActiveIndicatorRect(menuRoot)).toEqual({
      top: 200,
      height: 42,
    });
  });

  it('returns null when no menu item is active', () => {
    const menuRoot = document.createElement('ul');
    mockRect(menuRoot, 0, 400);

    expect(resolveActiveIndicatorRect(menuRoot)).toBeNull();
  });
});
