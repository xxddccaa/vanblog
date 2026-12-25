import { decode } from 'js-base64';
import { defaultMenu } from 'src/types/menu.dto';
import {
  defaultAdminLayoutSetting,
  defaultAutoBackupSetting,
  type LayoutSetting,
} from 'src/types/setting.dto';
import {
  BUILTIN_MENU_VERSION,
  buildInitialMenuData,
  cloneMenuItems,
  collectMenuValuesAndIds,
  encodeLayoutSettingValue,
  mergeAutoBackupSetting,
  mergeMenuSettingUpdate,
  normalizeAdminLayoutSetting,
  normalizeAdminThemeSetting,
  upgradeStoredMenuData,
} from './setting-normalizers.helper';

describe('setting-normalizers.helper', () => {
  it('deep clones menu trees and collects nested values and ids', () => {
    const source = [
      { id: 1, name: 'Parent', value: '/p', level: 0, children: [{ id: 2, name: 'Child', value: '/c', level: 1 }] },
    ];
    const cloned = cloneMenuItems(source);
    cloned[0].children![0].name = 'Changed';
    expect(source[0].children[0].name).toBe('Child');

    const collected = collectMenuValuesAndIds(source);
    expect([...collected.values]).toEqual(['/p', '/c']);
    expect([...collected.ids]).toEqual([1, 2]);
    expect(collected.maxId).toBe(2);
  });

  it('merges menu versions and builds initial menu data with collision-free ids', () => {
    expect(
      mergeMenuSettingUpdate({ builtinMenuVersion: 1 }, { data: [], builtinMenuVersion: 2 })
        .builtinMenuVersion,
    ).toBe(BUILTIN_MENU_VERSION);
    const initial = buildInitialMenuData(
      defaultMenu,
      [
        { name: 'Dup', value: '/' },
        { name: 'Custom', value: '/custom' },
      ],
      100,
    );
    expect(initial.builtinMenuVersion).toBe(BUILTIN_MENU_VERSION);
    expect(initial.data.find((item) => item.value === '/custom')?.id).toBe(100);
  });

  it('upgrades legacy v1 menu data through v3 without duplicating entries', () => {
    expect(
      upgradeStoredMenuData({ data: [], builtinMenuVersion: BUILTIN_MENU_VERSION }, defaultMenu),
    ).toEqual({ changed: false });

    const upgraded = upgradeStoredMenuData(
      {
        builtinMenuVersion: 1,
        data: [
          { id: 8, name: 'Home', value: '/', level: 0 },
          { id: 9, name: '个人动态', value: '/moment', level: 0 },
          { id: 7, name: 'About', value: '/about', level: 0 },
        ],
      },
      defaultMenu,
    );
    expect(upgraded.changed).toBe(true);
    const items = (upgraded.value as { data: Array<{ id: number; name: string; value: string }> }).data;
    expect(items.find((item) => item.value === '/moment')?.name).toBe('动态');
    expect(items.find((item) => item.value === '/series')).toBeDefined();
    expect(items.find((item) => item.value === '/works')).toBeDefined();
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);

    const swapped = upgradeStoredMenuData(
      {
        builtinMenuVersion: 2,
        data: [
          { id: 8, name: 'Series', value: '/series', level: 0 },
          { id: 0, name: 'Home', value: '/', level: 0 },
        ],
      },
      defaultMenu,
    );
    const swappedItems = (swapped.value as { data: Array<{ value: string }> }).data;
    expect(swappedItems[0].value).toBe('/');
    expect(swappedItems[1].value).toBe('/series');
  });

  it('normalizes admin layout, admin theme, and auto backup settings', () => {
    const [first, second] = defaultAdminLayoutSetting.menuItems;
    const layout = normalizeAdminLayoutSetting({
      menuItems: [
        { ...second, order: 0, visible: false },
        { ...first, order: 0, visible: true },
      ],
    });
    expect(layout.menuItems[0].key).toBe(first.key);
    expect(layout.menuItems[1].key).toBe(second.key);
    expect(layout.menuItems[1].visible).toBe(false);
    expect(layout.menuItems[1].order).toBe(1);

    expect(normalizeAdminThemeSetting({ darkPrimaryColor: '#ABCDEF' }).darkPrimaryColor).toBe('#abcdef');
    expect(mergeAutoBackupSetting(undefined)).toBe(defaultAutoBackupSetting);
    const mergedBackup = mergeAutoBackupSetting({
      enabled: true,
      aliyunpan: { ...defaultAutoBackupSetting.aliyunpan, enabled: true },
    });
    expect(mergedBackup.enabled).toBe(true);
    expect(mergedBackup.aliyunpan.enabled).toBe(true);
    expect(mergedBackup.aliyunpan.panPath).toBe(defaultAutoBackupSetting.aliyunpan.panPath);
  });

  it('encodes layout settings and emits animation css/script when base fields are omitted', () => {
    expect(encodeLayoutSettingValue(null)).toBeNull();
    const layoutInput: LayoutSetting = {
      html: '',
      head: '<meta name="k" content="v">',
      css: '.a{}',
      script: 'console.log(1)',
      animations: {
        enabled: true,
        snowflake: { enabled: true, color: '#ffffff', count: 10, speed: 1, size: 4 },
      },
    };
    const encoded = encodeLayoutSettingValue(layoutInput);
    expect(encoded).not.toBeNull();
    expect(Array.isArray(encoded?.head)).toBe(true);
    expect(decode(encoded?.css || '')).toContain('.a{}');
    expect(decode(encoded?.script || '')).toContain('console.log(1)');

    const animOnly = encodeLayoutSettingValue({
      html: '',
      head: '',
      css: '',
      script: '',
      animations: {
        enabled: true,
        snowflake: { enabled: true, color: '#ffffff', count: 10, speed: 1, size: 4 },
      },
    });
    expect(typeof animOnly?.css === 'string' && animOnly.css.length > 0).toBe(true);
  });
});
