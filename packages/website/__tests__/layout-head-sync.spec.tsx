// @vitest-environment jsdom
import React from "react";
import { act } from "react-dom/test-utils";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STYLE_CONFIG } from "@vanblog/style-engine";
import { ThemeContext } from "../utils/themeContext";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/head", () => ({
  default: () => null,
}));

vi.mock("next/router", () => ({
  useRouter: () => ({
    pathname: "/",
  }),
}));

vi.mock("../components/BackToTop", () => ({
  default: () => React.createElement("div", null, "back-to-top"),
}));

vi.mock("../components/NavBar", () => ({
  default: ({
    isOpen,
    setOpen,
  }: {
    isOpen: boolean;
    setOpen: (open: boolean) => void;
  }) =>
    React.createElement(
      "button",
      {
        "data-testid": "toggle-nav",
        onClick: () => setOpen(!isOpen),
      },
      "nav-bar",
    ),
}));

vi.mock("../components/MusicPlayer", () => ({
  default: () => React.createElement("div", null, "music-player"),
}));

vi.mock("../components/BaiduAnalysis", () => ({
  default: () => React.createElement("div", null, "baidu-analysis"),
}));

vi.mock("../components/gaAnalysis", () => ({
  default: () => React.createElement("div", null, "ga-analysis"),
}));

vi.mock("../components/CustomLayout", () => ({
  default: () => React.createElement("div", null, "custom-layout"),
}));

vi.mock("react-hot-toast", () => ({
  Toaster: () => React.createElement("div", null, "toaster"),
}));

vi.mock("../components/NavBarMobile", () => ({
  default: () => React.createElement("div", null, "nav-mobile"),
}));

vi.mock("../components/LayoutBody", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { className: "layout-body" }, children),
}));

vi.mock("../components/ImageBox", () => ({
  default: ({ alt }: { alt?: string }) => React.createElement("img", { alt: alt || "mock-image" }),
}));

vi.mock("../components/RunningTime", () => ({
  default: () => React.createElement("div", null, "running-time"),
}));

const createLayoutOption = (overrides: Record<string, unknown> = {}) => ({
  description: "Dong blog",
  ipcNumber: "",
  since: "2020-01-01T00:00:00.000Z",
  ipcHref: "",
  gaBeianNumber: "",
  gaBeianUrl: "",
  gaBeianLogoUrl: "",
  copyrightAggreement: "CC BY-NC-SA 4.0",
  logo: "/logo.svg",
  categories: [],
  favicon: "/favicon.ico",
  siteName: "Dong",
  siteDesc: "Dong blog",
  baiduAnalysisID: "",
  gaAnalysisID: "",
  logoDark: "/logo-dark.svg",
  version: "1.0.0",
  menus: [],
  showSubMenu: "false",
  showAdminButton: "false",
  showFriends: "false",
  headerLeftContent: "siteName",
  enableComment: "false",
  defaultTheme: "dark",
  enableCustomizing: "false",
  showDonateButton: "false",
  showCopyRight: "true",
  showRSS: "false",
  showExpirationReminder: "false",
  openArticleLinksInNewWindow: "false",
  showEditButton: "false",
  subMenuOffset: 0,
  homePageSize: 5,
  privateSite: "false",
  codeMaxLines: 12,
  showRunningTime: "false",
  backgroundImage: "",
  backgroundImageDark: "",
  styleConfig: DEFAULT_STYLE_CONFIG,
  ...overrides,
});

describe("layout head sync", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.documentElement.style.removeProperty("--bg-image");
    document.documentElement.style.removeProperty("--bg-image-dark");
  });

  it("syncs the favicon, title, description, and background CSS variables after hydration", async () => {
    const { default: Layout } = await import("../components/Layout");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const setPropertySpy = vi.spyOn(
      document.documentElement.style,
      "setProperty",
    );

    await act(async () => {
      root.render(
        React.createElement(
          Layout,
          {
            title: "Dong",
            sideBar: React.createElement("aside", null, "side-bar"),
            option: createLayoutOption({
              favicon: "https://www.dong-blog.fun/static/img/favicon.webp",
              backgroundImage: "https://www.dong-blog.fun/static/img/bg.webp",
              backgroundImageDark: "https://www.dong-blog.fun/static/img/bg-dark.webp",
            }),
          } as any,
          React.createElement("main", null, "page-shell"),
        ),
      );
    });

    expect(document.title).toBe("Dong");
    expect(
      document.head.querySelector("link[rel='icon'][data-vanblog-managed='true']")?.getAttribute("href"),
    ).toBe("https://www.dong-blog.fun/static/img/favicon.webp");
    expect(
      document.head.querySelector("meta[name='description'][data-vanblog-managed='true']")?.getAttribute("content"),
    ).toBe("Dong blog");
    expect(document.documentElement.style.getPropertyValue("--bg-image")).toContain("bg.webp");
    expect(document.documentElement.style.getPropertyValue("--bg-image-dark")).toContain(
      "bg-dark.webp",
    );
    expect(document.head.querySelector("link[data-vanblog-theme-link='true']")).toBeNull();
    expect(
      setPropertySpy.mock.calls.filter(([name]) =>
        String(name).startsWith("--vb-front-"),
      ),
    ).toHaveLength(0);

    await act(async () => {
      root.unmount();
    });
  });

  it("does not broadcast an unchanged theme when menu state changes", async () => {
    const { default: Layout } = await import("../components/Layout");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let themeConsumerRenders = 0;
    const ThemeConsumer = React.memo(() => {
      React.useContext(ThemeContext);
      themeConsumerRenders += 1;
      return React.createElement("div", null, "theme-consumer");
    });
    const child = React.createElement(ThemeConsumer);

    await act(async () => {
      root.render(
        React.createElement(
          Layout,
          {
            title: "Home",
            sideBar: null,
            option: createLayoutOption(),
          } as any,
          child,
        ),
      );
    });

    expect(themeConsumerRenders).toBe(1);

    await act(async () => {
      (
        container.querySelector(
          "[data-testid='toggle-nav']",
        ) as HTMLButtonElement
      ).click();
    });

    expect(themeConsumerRenders).toBe(1);

    await act(async () => {
      root.unmount();
    });
  });
});
