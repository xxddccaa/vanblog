import { MenuItem } from "../../api/getAllData";

const DETERMINISTIC_NAV_FALLBACK_ID = -9001;

const safeDecodePath = (rawPath: string) => {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
};

export const normalizeNavPathname = (pathname: string | null | undefined) => {
  const raw = String(pathname || "/").split(/[?#]/, 1)[0] || "/";
  const trimmed = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  return safeDecodePath(trimmed || "/");
};

export const isMenuItemActive = (
  itemValue: string,
  pathname: string | null | undefined,
) => {
  if (!itemValue || /^https?:\/\//i.test(itemValue)) {
    return false;
  }

  const current = normalizeNavPathname(pathname);
  const target = normalizeNavPathname(itemValue);

  if (target === "/") {
    return current === "/" || current.startsWith("/page/");
  }

  return current === target || current.startsWith(`${target}/`);
};

export const hasActiveChildMenu = (
  item: MenuItem,
  pathname: string | null | undefined,
) => Boolean(item.children?.some((child) => isMenuItemActive(child.value, pathname)));

export const isCategoryActive = (
  category: string,
  pathname: string | null | undefined,
) => {
  const current = normalizeNavPathname(pathname);
  return current === `/category/${category}`;
};

export const normalizeDisplayMenus = (
  menus: MenuItem[],
  pathname: string | null | undefined,
) => {
  const isNavPage = normalizeNavPathname(pathname) === "/nav";
  if (!isNavPage || menus.some((menu) => menu.value === "/nav")) {
    return menus;
  }

  const nextMenus = [...menus];
  const aboutIndex = nextMenus.findIndex((menu) => menu.value === "/about");
  const insertIndex = aboutIndex !== -1 ? aboutIndex : nextMenus.length;

  nextMenus.splice(insertIndex, 0, {
    id: DETERMINISTIC_NAV_FALLBACK_ID,
    name: "导航",
    value: "/nav",
    level: 0,
  });
  return nextMenus;
};
