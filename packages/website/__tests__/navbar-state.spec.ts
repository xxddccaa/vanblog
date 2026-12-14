// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  hasActiveChildMenu,
  isCategoryActive,
  isMenuItemActive,
  normalizeDisplayMenus,
} from "../components/NavBar/navState";

let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

describe("NavBar tab matching and active indicator", () => {
  it('highlights home only in the home view of the theme preview', async () => {
    const { default: NavItem } = await import('../components/NavBar/item');
    const { StyleConfigProvider } = await import('../utils/styleContext');
    mockPathname = '/preview/theme';
    const render = (previewPathname: string) => renderToStaticMarkup(
      React.createElement(StyleConfigProvider, { preview: true, previewPathname },
        React.createElement(NavItem, { item: { id: 1, name: 'Home', value: '/', level: 0 } }),
      ),
    );
    expect(render('/')).toContain('aria-current="page"');
    expect(render('/post/90001')).not.toContain('aria-current="page"');
  });

  it("matches top-level routes, nested routes, and home pagination", () => {
    expect(isMenuItemActive("/", "/")).toBe(true);
    expect(isMenuItemActive("/", "/page/2")).toBe(true);
    expect(isMenuItemActive("/", "/tag")).toBe(false);
    expect(isMenuItemActive("/tag", "/tag/Mermaid")).toBe(true);
    expect(isMenuItemActive("/category", "/category/Architecture")).toBe(true);
    expect(isMenuItemActive("https://github.com/example", "/")).toBe(false);
  });

  it("matches encoded category paths and child menus", () => {
    expect(isCategoryActive("Architecture", "/category/Architecture")).toBe(true);
    expect(isCategoryActive("Café & Notes", "/category/Caf%C3%A9%20%26%20Notes")).toBe(true);
    expect(isCategoryActive("Frontend", "/category/Backend")).toBe(false);

    expect(
      hasActiveChildMenu(
        {
          id: 10,
          name: "Explore",
          value: "/explore",
          level: 0,
          children: [{ id: 11, name: "Tags", value: "/tag", level: 1 }],
        } as any,
        "/tag/Next.js",
      ),
    ).toBe(true);
  });

  it("uses a deterministic id when injecting /nav on the nav route", () => {
    const baseMenus = [
      { id: 0, name: "Home", value: "/", level: 0 },
      { id: 1, name: "About", value: "/about", level: 0 },
    ];
    const first = normalizeDisplayMenus(baseMenus as any, "/nav");
    const second = normalizeDisplayMenus(baseMenus as any, "/nav");

    expect(first).toEqual(second);
    expect(first.map((m) => m.value)).toEqual(["/", "/nav", "/about"]);
  });

  it("marks the active nav tab with aria-current='page' without scale jitter", async () => {
    mockPathname = "/tag/Mermaid";
    const { default: NavItem } = await import("../components/NavBar/item");
    const activeHtml = renderToStaticMarkup(
      React.createElement(NavItem, {
        item: { id: 1, name: "Tags", value: "/tag", level: 0 },
      }),
    );
    const inactiveHtml = renderToStaticMarkup(
      React.createElement(NavItem, {
        item: { id: 2, name: "Timeline", value: "/timeline", level: 0 },
      }),
    );

    expect(activeHtml).toContain('aria-current="page"');
    expect(activeHtml).not.toContain("hover:scale-110");
    expect(inactiveHtml).not.toContain('aria-current="page"');
  });

  it("applies list-none to dropdown and category submenu lists", async () => {
    mockPathname = "/category/Engineering";
    const { default: NavItem } = await import("../components/NavBar/item");
    const dropdownHtml = renderToStaticMarkup(
      React.createElement(NavItem, {
        item: {
          id: 10,
          name: "Explore",
          value: "/explore",
          level: 0,
          children: [{ id: 11, name: "Tags", value: "/tag", level: 1 }],
        },
      }),
    );

    expect(dropdownHtml).toContain("<ul class=\"list-none");
    expect(dropdownHtml).toContain('aria-haspopup="true"');
    expect(dropdownHtml).toContain('aria-expanded="false"');
  });
});
