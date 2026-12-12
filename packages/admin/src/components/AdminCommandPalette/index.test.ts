import { describe, expect, it } from 'vitest';

import { buildCommandPaletteItems, filterCommandPaletteItems } from './index';

describe('AdminCommandPalette helpers', () => {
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
});
