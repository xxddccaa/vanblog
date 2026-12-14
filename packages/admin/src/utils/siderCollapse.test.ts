import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_DEFAULT_VIEWPORT_WIDTH,
  ADMIN_SIDER_COLLAPSE_STORAGE_KEY,
  ADMIN_SIDER_NARROW_BREAKPOINT,
  getInitialSiderCollapsed,
  readDesktopCollapsedPreference,
  writeDesktopCollapsedPreference,
} from './siderCollapse';

describe('admin sider collapse defaults and storage helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('defaults first-time desktop visitors to collapsed when no preference is stored', () => {
    expect(window.localStorage.getItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY)).toBeNull();
    expect(readDesktopCollapsedPreference()).toBe(true);
    expect(getInitialSiderCollapsed(ADMIN_DEFAULT_VIEWPORT_WIDTH)).toBe(true);
  });

  it('respects stored expanded and collapsed desktop preferences', () => {
    writeDesktopCollapsedPreference(false);
    expect(window.localStorage.getItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY)).toBe('false');
    expect(readDesktopCollapsedPreference()).toBe(false);
    expect(getInitialSiderCollapsed(ADMIN_DEFAULT_VIEWPORT_WIDTH)).toBe(false);

    writeDesktopCollapsedPreference(true);
    expect(window.localStorage.getItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY)).toBe('true');
    expect(readDesktopCollapsedPreference()).toBe(true);
    expect(getInitialSiderCollapsed(ADMIN_DEFAULT_VIEWPORT_WIDTH)).toBe(true);
  });

  it('keeps narrow viewports collapsed even when desktop preference is expanded', () => {
    writeDesktopCollapsedPreference(false);
    expect(getInitialSiderCollapsed(ADMIN_SIDER_NARROW_BREAKPOINT - 1)).toBe(true);
    expect(getInitialSiderCollapsed(ADMIN_SIDER_NARROW_BREAKPOINT)).toBe(false);
  });

  it('falls back safely to collapsed when storage is missing or throws', () => {
    const throwingStorage = {
      getItem: vi.fn(() => {
        throw new Error('storage blocked');
      }),
      setItem: vi.fn(() => {
        throw new Error('storage blocked');
      }),
    };

    expect(readDesktopCollapsedPreference(null)).toBe(true);
    expect(readDesktopCollapsedPreference(throwingStorage)).toBe(true);
    expect(getInitialSiderCollapsed(1280, throwingStorage)).toBe(true);
    expect(() => writeDesktopCollapsedPreference(false, throwingStorage)).not.toThrow();
    expect(() => writeDesktopCollapsedPreference(false, null)).not.toThrow();
  });
});
