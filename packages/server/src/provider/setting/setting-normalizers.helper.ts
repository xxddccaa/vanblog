import { normalizeAdminStyleConfig } from '@vanblog/style-engine';
import { encode } from 'js-base64';
import { MenuItem } from 'src/types/menu.dto';
import {
  AdminLayoutSetting,
  AdminThemeSetting,
  AutoBackupSetting,
  LayoutSetting,
  MenuSetting,
  defaultAdminLayoutSetting,
  defaultAutoBackupSetting,
} from 'src/types/setting.dto';
import { generateAnimationCode } from './animation-code.generator';
import { parseHtmlToHeadTagArr } from './htmlParser';

export const BUILTIN_MENU_VERSION = 3;

export interface MenuItemNode extends Omit<MenuItem, 'children'> {
  children?: MenuItemNode[];
}

export function cloneMenuItems(items: ReadonlyArray<MenuItem | MenuItemNode>): MenuItemNode[] {
  return (Array.isArray(items) ? items : []).map((item) => {
    const rawChildren = (item as { children?: unknown }).children;
    const base: MenuItemNode = {
      id: item.id,
      name: item.name,
      value: item.value,
      level: item.level,
    };
    if (Array.isArray(rawChildren)) {
      base.children = cloneMenuItems(rawChildren as MenuItemNode[]);
    }
    return base;
  });
}

export function collectMenuValuesAndIds(items: ReadonlyArray<unknown>) {
  const values = new Set<string>();
  const ids = new Set<number>();
  let maxId = 0;
  const visit = (list: ReadonlyArray<unknown>) => {
    for (const rawItem of list || []) {
      if (!rawItem || typeof rawItem !== 'object') {
        continue;
      }
      const item = rawItem as { value?: unknown; id?: unknown; children?: unknown };
      const val = String(item.value || '').trim();
      if (val) {
        values.add(val);
      }
      const numId = Number(item.id);
      if (Number.isFinite(numId)) {
        ids.add(numId);
        if (numId > maxId) {
          maxId = numId;
        }
      }
      if (Array.isArray(item.children)) {
        visit(item.children);
      }
    }
  };
  visit(items);
  return { values, ids, maxId };
}

export function mergeMenuSettingUpdate(
  oldValue: Partial<MenuSetting> | null | undefined,
  dto: MenuSetting,
) {
  const prevVersion = Number(oldValue?.builtinMenuVersion || 0);
  return {
    ...oldValue,
    ...dto,
    builtinMenuVersion: Math.max(
      Number(dto?.builtinMenuVersion || 0),
      prevVersion,
      BUILTIN_MENU_VERSION,
    ),
  };
}

export function buildInitialMenuData(
  defaultItems: ReadonlyArray<MenuItem>,
  oldMenus: ReadonlyArray<{ name?: string; value?: string }>,
  nowMs = Date.now(),
): { data: MenuItemNode[]; builtinMenuVersion: number } {
  const toInsert = cloneMenuItems(defaultItems);
  const { values: existingValues, ids: usedIds, maxId } = collectMenuValuesAndIds(toInsert);
  let nextFallbackId = Math.max(nowMs, maxId + 1);
  for (const item of oldMenus) {
    const val = String(item?.value || '').trim();
    if (!val || existingValues.has(val)) {
      continue;
    }
    while (usedIds.has(nextFallbackId)) {
      nextFallbackId += 1;
    }
    usedIds.add(nextFallbackId);
    existingValues.add(val);
    toInsert.push({
      id: nextFallbackId,
      level: 0,
      name: item.name || '',
      value: val,
    });
  }
  return {
    data: toInsert,
    builtinMenuVersion: BUILTIN_MENU_VERSION,
  };
}

export function upgradeStoredMenuData(
  storedValue: Partial<MenuSetting> | null | undefined,
  defaultItems: ReadonlyArray<MenuItem>,
): { changed: boolean; value?: Record<string, unknown> } {
  const baseValue = storedValue || {};
  const storedVersion = Number(baseValue.builtinMenuVersion || 0);
  if (storedVersion >= BUILTIN_MENU_VERSION) {
    return { changed: false };
  }

  const merged = cloneMenuItems(Array.isArray(baseValue.data) ? baseValue.data : []);
  if (storedVersion < 2) {
    for (const item of merged) {
      if (item.value === '/moment' && item.name === '个人动态') {
        item.name = '动态';
      }
    }

    const { values: existingValues, ids: usedIds, maxId } = collectMenuValuesAndIds(merged);
    let maxAllocatedId = maxId;
    const allocateMenuId = (preferredId: number) => {
      if (!usedIds.has(preferredId)) {
        usedIds.add(preferredId);
        if (preferredId > maxAllocatedId) {
          maxAllocatedId = preferredId;
        }
        return preferredId;
      }
      maxAllocatedId += 1;
      while (usedIds.has(maxAllocatedId)) {
        maxAllocatedId += 1;
      }
      usedIds.add(maxAllocatedId);
      return maxAllocatedId;
    };

    const seriesDefault = defaultItems.find((item) => item.value === '/series');
    if (seriesDefault && !existingValues.has('/series')) {
      existingValues.add('/series');
      const homeIdx = merged.findIndex((item) => item.value === '/');
      const insertIdx = homeIdx !== -1 ? homeIdx + 1 : 0;
      merged.splice(insertIdx, 0, {
        ...cloneMenuItems([seriesDefault])[0],
        id: allocateMenuId(seriesDefault.id),
      });
    }

    const worksDefault = defaultItems.find((item) => item.value === '/works');
    if (worksDefault && !existingValues.has('/works')) {
      existingValues.add('/works');
      const seriesIdx = merged.findIndex((item) => item.value === '/series');
      const homeIdx = merged.findIndex((item) => item.value === '/');
      const insertIdx = seriesIdx !== -1 ? seriesIdx + 1 : homeIdx !== -1 ? homeIdx + 1 : 0;
      merged.splice(insertIdx, 0, {
        ...cloneMenuItems([worksDefault])[0],
        id: allocateMenuId(worksDefault.id),
      });
    }

    for (const defItem of defaultItems) {
      if (defItem.value === '/series' || defItem.value === '/works') {
        continue;
      }
      if (existingValues.has(defItem.value)) {
        continue;
      }
      existingValues.add(defItem.value);
      const entry: MenuItemNode = {
        ...cloneMenuItems([defItem])[0],
        id: allocateMenuId(defItem.id),
      };
      const aboutIdx = merged.findIndex((item) => item.value === '/about');
      if (aboutIdx !== -1) {
        merged.splice(aboutIdx, 0, entry);
      } else {
        merged.push(entry);
      }
    }
  }

  if (
    storedVersion < 3 &&
    merged.length >= 2 &&
    merged[0]?.value === '/series' &&
    merged[1]?.value === '/'
  ) {
    const [seriesItem, homeItem] = merged;
    merged[0] = homeItem;
    merged[1] = seriesItem;
  }

  return {
    changed: true,
    value: {
      ...baseValue,
      data: merged,
      builtinMenuVersion: BUILTIN_MENU_VERSION,
    },
  };
}

export function normalizeAdminThemeSetting(
  value?: Partial<AdminThemeSetting> | null,
): AdminThemeSetting {
  return normalizeAdminStyleConfig(value);
}

export function normalizeAdminLayoutSetting(
  value?: Partial<AdminLayoutSetting> | null,
): AdminLayoutSetting {
  const persistedItems = Array.isArray(value?.menuItems) ? value.menuItems : [];
  const persistedByKey = new Map(persistedItems.map((item) => [item?.key, item]));
  const defaultOrderByKey = new Map(
    defaultAdminLayoutSetting.menuItems.map((item, index) => [item.key, index]),
  );

  const normalizedItems = defaultAdminLayoutSetting.menuItems
    .map((defaultItem) => {
      const persistedItem = persistedByKey.get(defaultItem.key);
      return {
        ...defaultItem,
        ...(persistedItem || {}),
        key: defaultItem.key,
        path: defaultItem.path,
        originalName: defaultItem.originalName,
        order: typeof persistedItem?.order === 'number' ? persistedItem.order : defaultItem.order,
        visible:
          typeof persistedItem?.visible === 'boolean'
            ? persistedItem.visible
            : defaultItem.visible,
      };
    })
    .sort((left, right) => {
      if (left.order === right.order) {
        return (defaultOrderByKey.get(left.key) || 0) - (defaultOrderByKey.get(right.key) || 0);
      }
      return left.order - right.order;
    })
    .map((item, index) => ({
      ...item,
      order: index,
    }));

  return {
    menuItems: normalizedItems,
  };
}

export function mergeAutoBackupSetting(
  rawValue: Partial<AutoBackupSetting> | null | undefined,
): AutoBackupSetting {
  if (!rawValue) {
    return defaultAutoBackupSetting;
  }
  return {
    ...defaultAutoBackupSetting,
    ...rawValue,
    aliyunpan: {
      ...defaultAutoBackupSetting.aliyunpan,
      ...(rawValue.aliyunpan || {}),
    },
  };
}

export interface EncodedLayoutSetting {
  head?: ReturnType<typeof parseHtmlToHeadTagArr>;
  css?: string;
  script?: string;
  animations?: LayoutSetting['animations'];
  [key: string]: unknown;
}

export function encodeLayoutSettingValue(
  dto: LayoutSetting | null | undefined,
): EncodedLayoutSetting | null {
  if (!dto) {
    return null;
  }
  const res: EncodedLayoutSetting = {};
  let additionalCss = '';
  let additionalScript = '';

  const hasAnyAnimationEnabled =
    dto.animations &&
    (dto.animations.enabled ||
      dto.animations.snowflake?.enabled ||
      dto.animations.particles?.enabled ||
      dto.animations.heartClick?.enabled ||
      dto.animations.mouseDrag?.enabled);

  if (hasAnyAnimationEnabled) {
    const animationCode = generateAnimationCode(dto.animations);
    additionalCss = animationCode.css || '';
    additionalScript = animationCode.script || '';
  }

  for (const key of Object.keys(dto) as Array<keyof LayoutSetting>) {
    if (key === 'head') {
      res[key] = parseHtmlToHeadTagArr(dto[key]);
    } else if (key === 'animations') {
      res[key] = dto[key];
    } else if (key === 'css') {
      const existingCss = dto[key] || '';
      const finalCss = existingCss + (additionalCss ? '\n' + additionalCss : '');
      res[key] = encode(finalCss);
    } else if (key === 'script') {
      const existingScript = dto[key] || '';
      const finalScript = existingScript + (additionalScript ? '\n' + additionalScript : '');
      res[key] = encode(finalScript);
    } else {
      res[key] = encode(String(dto[key] ?? ''));
    }
  }

  // Emit generated animation assets even when the caller omitted base css/script fields.
  if (additionalCss && !dto.css) {
    res.css = encode(additionalCss);
  }
  if (additionalScript && !dto.script) {
    res.script = encode(additionalScript);
  }

  return res;
}
