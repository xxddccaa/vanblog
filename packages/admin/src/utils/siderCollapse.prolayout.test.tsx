import { ProLayout } from '@ant-design/pro-components';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SIDER_COLLAPSE_STORAGE_KEY,
  getAdminSiderLayoutProps,
  writeDesktopCollapsedPreference,
} from './siderCollapse';

const originalMatchMedia = window.matchMedia;

function installDesktopMatchMedia(width = 1280) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => {
      const maxMatch = query.match(/max-width:\s*([\d.]+)px/);
      const minMatch = query.match(/min-width:\s*([\d.]+)px/);
      let matches = false;
      if (maxMatch) {
        matches = width <= Number.parseFloat(maxMatch[1]);
      } else if (minMatch) {
        matches = width >= Number.parseFloat(minMatch[1]);
      }
      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      };
    },
  });
}

describe('ProLayout initial collapsed state regression', () => {
  beforeAll(() => {
    if (typeof window.ResizeObserver === 'undefined') {
      class MockResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      (window as any).ResizeObserver = MockResizeObserver;
    }
  });

  beforeEach(() => {
    window.localStorage.clear();
    installDesktopMatchMedia(1280);
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    });
    vi.restoreAllMocks();
  });

  it('keeps real ProLayout collapsed on first 1280px mount when no preference is stored', () => {
    expect(window.localStorage.getItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY)).toBeNull();
    const onCollapse = vi.fn();

    const { container } = render(
      <ProLayout
        {...getAdminSiderLayoutProps(1280)}
        layout="side"
        fixSiderbar
        route={{ path: '/', routes: [{ path: '/welcome', name: 'Welcome' }] }}
        location={{ pathname: '/welcome' }}
        onCollapse={onCollapse}
      >
        <div>body</div>
      </ProLayout>,
    );

    const sider = container.querySelector('.ant-layout-sider');
    expect(sider).toBeTruthy();
    expect(sider?.classList.contains('ant-layout-sider-collapsed')).toBe(true);
    expect(onCollapse).not.toHaveBeenCalledWith(false);
  });

  it('keeps real ProLayout collapsed on 1280px mount when stored preference is true', () => {
    writeDesktopCollapsedPreference(true);
    const onCollapse = vi.fn();

    const { container } = render(
      <ProLayout
        {...getAdminSiderLayoutProps(1280)}
        layout="side"
        fixSiderbar
        route={{ path: '/', routes: [{ path: '/welcome', name: 'Welcome' }] }}
        location={{ pathname: '/welcome' }}
        onCollapse={onCollapse}
      >
        <div>body</div>
      </ProLayout>,
    );

    const sider = container.querySelector('.ant-layout-sider');
    expect(sider).toBeTruthy();
    expect(sider?.classList.contains('ant-layout-sider-collapsed')).toBe(true);
    expect(onCollapse).not.toHaveBeenCalledWith(false);
  });

  it('renders real ProLayout expanded on 1280px mount when stored preference is false', () => {
    writeDesktopCollapsedPreference(false);
    const onCollapse = vi.fn();

    const { container } = render(
      <ProLayout
        {...getAdminSiderLayoutProps(1280)}
        layout="side"
        fixSiderbar
        route={{ path: '/', routes: [{ path: '/welcome', name: 'Welcome' }] }}
        location={{ pathname: '/welcome' }}
        onCollapse={onCollapse}
      >
        <div>body</div>
      </ProLayout>,
    );

    const sider = container.querySelector('.ant-layout-sider');
    expect(sider).toBeTruthy();
    expect(sider?.classList.contains('ant-layout-sider-collapsed')).toBe(false);
  });
});
