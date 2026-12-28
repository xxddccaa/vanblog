// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acquireKeyboardLayer,
  KEYBOARD_LAYER_WORK_PLAYGROUND,
  resetKeyboardLayers,
} from "../utils/keyboardLayers";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const headroomInstances: Array<{
  init: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  pin: ReturnType<typeof vi.fn>;
}> = [];

vi.mock("headroom.js", () => ({
  default: class MockHeadroom {
    init = vi.fn();
    destroy = vi.fn();
    pin = vi.fn();

    constructor() {
      headroomInstances.push(this);
    }
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

vi.mock("next/dynamic", () => ({
  default: () => (props: { visible?: boolean }) =>
    props.visible
      ? React.createElement("div", { "data-testid": "search-card" }, "search")
      : null,
}));

vi.mock("../components/ThemeButton", () => ({
  default: () => React.createElement("div", null, "theme"),
}));

vi.mock("../components/KeyCard", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "key-card-shortcut" }, "key"),
}));

vi.mock("../components/AdminButton", () => ({
  default: () => React.createElement("div", null, "admin"),
}));

vi.mock("../components/RssButton", () => ({
  default: () => React.createElement("div", null, "rss"),
}));

vi.mock("../components/NavBar/item", () => ({
  default: () => React.createElement("li", null, "menu"),
}));

const createProps = (overrides: Record<string, unknown> = {}) => ({
  logo: "/logo.svg",
  logoDark: "",
  categories: [],
  setOpen: vi.fn(),
  isOpen: false,
  siteName: "VanBlog",
  menus: [] as any[],
  showSubMenu: "false" as const,
  showAdminButton: "false" as const,
  showFriends: "false" as const,
  showRSS: "false" as const,
  headerLeftContent: "siteName" as const,
  defaultTheme: "dark" as const,
  subMenuOffset: 0,
  openArticleLinksInNewWindow: false,
  ...overrides,
});

describe("NavBar Headroom lifecycle", () => {
  afterEach(() => {
    headroomInstances.length = 0;
    resetKeyboardLayers();
    document.body.innerHTML = "";
  });

  it("keeps one instance across menu state changes and destroys it on unmount", async () => {
    const { default: NavBar } = await import("../components/NavBar");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const setOpen = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(NavBar, createProps({ setOpen, isOpen: false })),
      );
    });

    expect(headroomInstances).toHaveLength(1);
    expect(headroomInstances[0].init).toHaveBeenCalledTimes(1);

    const searchButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="搜索"]',
    );
    expect(searchButton).not.toBeNull();
    expect(searchButton?.getAttribute("title")).toBe("搜索");
    expect(searchButton?.textContent).toBe("");
    expect(searchButton?.children).toHaveLength(1);
    expect(searchButton?.firstElementChild?.tagName).toBe("SPAN");
    expect(searchButton?.querySelectorAll("svg")).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="key-card-shortcut"]'),
    ).toBeNull();
    const searchIcon = searchButton?.querySelector("svg");
    expect(searchIcon?.getAttribute("fill")).toBe("currentColor");
    expect(searchIcon?.parentElement?.className).toContain("text-vb-ink-secondary");
    expect(container.querySelector('[data-testid="search-card"]')).toBeNull();

    await act(async () => {
      searchButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="search-card"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector('[data-testid="search-card"]')).toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", ctrlKey: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector('[data-testid="search-card"]')).toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "K", metaKey: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).not.toBeNull();

    await act(async () => {
      root.render(
        React.createElement(NavBar, createProps({ setOpen, isOpen: true })),
      );
    });
    await act(async () => {
      root.render(
        React.createElement(NavBar, createProps({ setOpen, isOpen: false })),
      );
    });

    expect(headroomInstances).toHaveLength(1);
    expect(headroomInstances[0].destroy).not.toHaveBeenCalled();

    const mobileToggle = container.querySelector<HTMLButtonElement>('#nav button[aria-expanded]');
    expect(mobileToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(mobileToggle?.getAttribute('aria-label')).toBeTruthy();
    expect(mobileToggle?.classList.contains('lg:hidden')).toBe(true);
    const desktopMenu = container.querySelector('.nav-content > ul');
    expect(desktopMenu?.classList.contains('lg:flex')).toBe(true);
    expect(desktopMenu?.classList.contains('whitespace-nowrap')).toBe(true);
    await act(async () => {
      mobileToggle?.dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });

    expect(headroomInstances[0].pin).toHaveBeenCalledTimes(1);
    expect(setOpen).toHaveBeenCalledWith(true);

    await act(async () => {
      root.unmount();
    });

    expect(headroomInstances[0].destroy).toHaveBeenCalledTimes(1);
  });

  it("moves the whole nav out of view, including the category sub-bar", () => {
    const globalsCss = fs.readFileSync(
      path.join(__dirname, "../styles/globals.css"),
      "utf8",
    );
    const unpinnedRule = globalsCss.match(/\.headroom--unpinned\s*\{[^}]*\}/);

    expect(unpinnedRule).not.toBeNull();
    expect(unpinnedRule?.[0]).toMatch(/transform:\s*translateY\(-100%\)/);
  });

  it("suppresses search hotkeys while a playground layer is on top and restores them after release", async () => {
    const { default: NavBar } = await import("../components/NavBar");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(NavBar, createProps()));
    });

    const releasePlayground = acquireKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND);
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).toBeNull();
    releasePlayground();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).not.toBeNull();

    const releaseTopPlayground = acquireKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND);
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).not.toBeNull();
    releaseTopPlayground();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
      );
    });
    expect(container.querySelector('[data-testid="search-card"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
