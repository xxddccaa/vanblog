import { cleanup, render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@umijs/max', () => ({
  history: {
    listen: () => () => {},
  },
}));

import AdminSiderEnhancer, { resolveActiveIndicatorRect } from './index';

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
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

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

  it('dispatches bubbling mouseover on collapsed submenu click and restores container on unmount', async () => {
    const sider = document.createElement('aside');
    sider.className = 'ant-pro-sider ant-pro-sider-collapsed';

    const container = document.createElement('div');
    container.style.position = 'static';
    mockRect(container, 0, 400);

    const menuRoot = document.createElement('ul');
    menuRoot.className = 'ant-pro-sider-menu ant-menu ant-menu-inline-collapsed';
    mockRect(menuRoot, 0, 400);

    const submenu = document.createElement('li');
    submenu.className = 'ant-menu-submenu';
    const title = document.createElement('div');
    title.className = 'ant-menu-submenu-title';
    const leaf = document.createElement('li');
    leaf.className = 'ant-menu-item ant-menu-item-selected';
    mockRect(leaf, 100, 40);

    submenu.appendChild(title);
    menuRoot.appendChild(submenu);
    menuRoot.appendChild(leaf);
    container.appendChild(menuRoot);
    sider.appendChild(container);
    document.body.appendChild(sider);

    const mouseoverSpy = vi.fn();
    title.addEventListener('mouseover', mouseoverSpy);

    const { unmount } = render(React.createElement(AdminSiderEnhancer));

    await waitFor(() => {
      expect(container.querySelector(':scope > .admin-sider-sliding-indicator')).toBeTruthy();
    });
    expect(container.style.position).toBe('relative');

    title.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(mouseoverSpy).toHaveBeenCalledTimes(1);
    expect(mouseoverSpy.mock.calls[0][0].relatedTarget).toBe(document.body);

    unmount();
    expect(container.querySelector(':scope > .admin-sider-sliding-indicator')).toBeNull();
    expect(container.style.position).toBe('');
  });

  it('stops scheduling RAF syncs once menu DOM and indicator geometry stabilize', async () => {
    const sider = document.createElement('aside');
    sider.className = 'ant-pro-sider';

    const container = document.createElement('div');
    mockRect(container, 0, 400);

    const menuRoot = document.createElement('ul');
    menuRoot.className = 'ant-pro-sider-menu ant-menu';
    mockRect(menuRoot, 0, 400);

    const leaf = document.createElement('li');
    leaf.className = 'ant-menu-item ant-menu-item-selected';
    mockRect(leaf, 80, 40);

    menuRoot.appendChild(leaf);
    container.appendChild(menuRoot);
    sider.appendChild(container);
    document.body.appendChild(sider);

    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
    const { unmount } = render(React.createElement(AdminSiderEnhancer));

    await waitFor(() => {
      const pill = container.querySelector(':scope > .admin-sider-sliding-indicator');
      expect(pill?.classList.contains('is-animated')).toBe(true);
    });

    // Wait past the 500ms settle timers so initial stabilization finishes completely.
    await new Promise((resolve) => setTimeout(resolve, 650));
    const settledCallCount = rafSpy.mock.calls.length;

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(rafSpy.mock.calls.length).toBe(settledCallCount);

    unmount();
  });
});
