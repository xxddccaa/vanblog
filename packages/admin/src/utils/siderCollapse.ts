export const ADMIN_SIDER_COLLAPSE_STORAGE_KEY = 'vanblog.admin.sider.collapsed';
export const ADMIN_SIDER_NARROW_BREAKPOINT = 768;
export const ADMIN_DEFAULT_VIEWPORT_WIDTH = 1280;

const getSafeStorage = (): Storage | null => {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Default desktop visitors to a collapsed sidebar until they explicitly expand
 * and persist a preference in localStorage.
 */
export function readDesktopCollapsedPreference(
  storage: Pick<Storage, 'getItem'> | null = getSafeStorage(),
): boolean {
  if (!storage) {
    return true;
  }
  try {
    const raw = storage.getItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY);
    if (raw === null) {
      return true;
    }
    return raw === 'true';
  } catch {
    return true;
  }
}

export function writeDesktopCollapsedPreference(
  collapsed: boolean,
  storage: Pick<Storage, 'setItem'> | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(ADMIN_SIDER_COLLAPSE_STORAGE_KEY, String(Boolean(collapsed)));
  } catch {
    // Ignore storage quota or restricted-origin errors.
  }
}

export function getInitialSiderCollapsed(
  viewportWidth: number = typeof window === 'undefined'
    ? ADMIN_DEFAULT_VIEWPORT_WIDTH
    : window.innerWidth,
  storage: Pick<Storage, 'getItem'> | null = getSafeStorage(),
): boolean {
  if (viewportWidth < ADMIN_SIDER_NARROW_BREAKPOINT) {
    return true;
  }
  return readDesktopCollapsedPreference(storage);
}

export function getAdminSiderLayoutProps(
  viewportWidth: number = typeof window === 'undefined'
    ? ADMIN_DEFAULT_VIEWPORT_WIDTH
    : window.innerWidth,
  storage: Pick<Storage, 'getItem'> | null = getSafeStorage(),
): { defaultCollapsed: boolean; breakpoint: false } {
  return {
    defaultCollapsed: getInitialSiderCollapsed(viewportWidth, storage),
    // Disable ProLayout's default 'lg' Sider breakpoint so desktop mounts do not
    // override defaultCollapsed=true before SiderCollapseSync runs.
    breakpoint: false,
  };
}
