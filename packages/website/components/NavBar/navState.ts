import { MenuItem } from "../../api/getAllData";

const DETERMINISTIC_NAV_FALLBACK_ID = -9001;
const DETERMINISTIC_SERIES_FALLBACK_ID = -9002;
const DETERMINISTIC_WORKS_FALLBACK_ID = -9003;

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
  const normalizedPath = normalizeNavPathname(pathname);
  const nextMenus = Array.isArray(menus) ? [...menus] : [];

  const insertBeforeAbout = (entry: MenuItem) => {
    const aboutIndex = nextMenus.findIndex((menu) => menu.value === "/about");
    const insertIndex = aboutIndex !== -1 ? aboutIndex : nextMenus.length;
    nextMenus.splice(insertIndex, 0, entry);
  };

  if (
    (normalizedPath === "/series" || normalizedPath.startsWith("/series/")) &&
    !nextMenus.some((menu) => menu.value === "/series")
  ) {
    insertBeforeAbout({
      id: DETERMINISTIC_SERIES_FALLBACK_ID,
      name: "专栏",
      value: "/series",
      level: 0,
    });
  }

  if (
    (normalizedPath === "/works" || normalizedPath.startsWith("/works/")) &&
    !nextMenus.some((menu) => menu.value === "/works")
  ) {
    insertBeforeAbout({
      id: DETERMINISTIC_WORKS_FALLBACK_ID,
      name: "作品",
      value: "/works",
      level: 0,
    });
  }

  if (normalizedPath === "/nav" && !nextMenus.some((menu) => menu.value === "/nav")) {
    insertBeforeAbout({
      id: DETERMINISTIC_NAV_FALLBACK_ID,
      name: "导航",
      value: "/nav",
      level: 0,
    });
  }

  return nextMenus;
};
