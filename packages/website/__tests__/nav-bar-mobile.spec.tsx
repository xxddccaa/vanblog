import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const menuSpy = vi.fn(
  ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { className: "menu-mock" }, children),
);

vi.mock("react-burger-menu", () => ({
  slide: (props: any) => menuSpy(props),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href }, children),
}));

describe("NavBarMobile", () => {
  it("passes explicit fallback props required by react-burger-menu", async () => {
    const { default: NavBarMobile } = await import("../components/NavBarMobile");

    const html = renderToStaticMarkup(
      React.createElement(NavBarMobile, {
        isOpen: false,
        setIsOpen: vi.fn(),
        showAdminButton: "false",
        showFriends: "false",
        menus: [{ id: 1, name: "首页", value: "/", level: 0 }],
      }),
    );

    expect(html).toContain("menu-mock");
    expect(menuSpy).toHaveBeenCalledTimes(1);
    expect(menuSpy.mock.calls[0][0]).toMatchObject({
      styles: {},
      itemListElement: "nav",
      customCrossIcon: false,
      customBurgerIcon: false,
    });
  });

  it("sets rel='noopener noreferrer' on external and admin target='_blank' links", async () => {
    const { default: NavBarMobile } = await import("../components/NavBarMobile");

    const html = renderToStaticMarkup(
      React.createElement(NavBarMobile, {
        isOpen: true,
        setIsOpen: vi.fn(),
        showAdminButton: "true",
        showFriends: "false",
        menus: [
          { id: 1, name: "Home", value: "/", level: 0 },
          { id: 2, name: "GitHub", value: "https://github.com/example", level: 0 },
        ],
      }),
    );

    const blankLinks = html.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
    expect(blankLinks.length).toBeGreaterThanOrEqual(2);
    for (const tag of blankLinks) {
      expect(tag).toContain('rel="noopener noreferrer"');
    }
  });

  it("overrides the active item hover background with semantic tokens", async () => {
    const { default: NavBarMobile } = await import("../components/NavBarMobile");

    const html = renderToStaticMarkup(
      React.createElement(NavBarMobile, {
        isOpen: true,
        setIsOpen: vi.fn(),
        showAdminButton: "false",
        showFriends: "false",
        menus: [
          { id: 1, name: "首页", value: "/", level: 0 },
          { id: 2, name: "归档", value: "/archive", level: 0 },
        ],
      }),
    );

    const items: string[] = html.match(/<li\b[^>]*>/g) ?? [];
    const activeItem = items.find((item) => item.includes("bg-vb-accent-soft"));
    expect(activeItem).toBeDefined();
    expect(activeItem).toContain("hover:bg-vb-surface-muted");
    expect(activeItem).toContain("hover:text-vb-accent");
    expect(activeItem).not.toContain("hover:bg-gray-100");
  });
});
