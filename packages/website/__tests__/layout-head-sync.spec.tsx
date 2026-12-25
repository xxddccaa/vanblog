// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STYLE_CONFIG } from "@vanblog/style-engine";
import { ThemeContext } from "../utils/themeContext";
import { buildPostMetadata } from "../utils/seoMetadata";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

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

  it("syncs the favicon, title, and background CSS variables without injecting SEO meta tags", async () => {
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
    expect(document.head.querySelector("meta[name='description']")).toBeNull();
    expect(document.head.querySelector("meta[name='robots']")).toBeNull();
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

  it("preserves noindex robots metadata after hydrating a private or non-discoverable post", async () => {
    const publicMeta = {
      version: "1.0.0",
      tags: [],
      totalArticles: 1,
      totalWordCount: 100,
      menus: [],
      meta: {
        links: [],
        socials: [],
        rewards: [],
        categories: [],
        about: { updatedAt: "", content: "" },
        siteInfo: {
          siteName: "Dong",
          siteDesc: "Private site description",
          baseUrl: "https://blog.example.com",
          favicon: "/logo.svg",
          privateSite: "false",
        },
      },
    } as any;
    const privateArticle = {
      id: 42,
      title: "Secret Draft",
      content: "Confidential details",
      private: true,
      publicDiscoverable: false,
      hidden: true,
    } as any;
    const metadata = buildPostMetadata(publicMeta, privateArticle);
    expect(metadata.robots).toEqual({ index: false, follow: false });

    const robotsMeta = document.createElement("meta");
    robotsMeta.setAttribute("name", "robots");
    robotsMeta.setAttribute("content", "noindex, nofollow");
    document.head.appendChild(robotsMeta);

    const descMeta = document.createElement("meta");
    descMeta.setAttribute("name", "description");
    descMeta.setAttribute("content", String(metadata.description));
    document.head.appendChild(descMeta);

    const { default: Layout } = await import("../components/Layout");
    const element = React.createElement(
      Layout,
      {
        title: "Secret Draft",
        sideBar: React.createElement("aside", null, "side-bar"),
        option: createLayoutOption({
          description: "Site-wide fallback description",
          siteDesc: "Site-wide fallback description",
        }),
      } as any,
      React.createElement("main", null, "private-post"),
    );

    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, element);
    });

    const robotsTags = Array.from(document.head.querySelectorAll("meta[name='robots']"));
    expect(robotsTags).toHaveLength(1);
    expect(robotsTags[0].getAttribute("content")).toBe("noindex, nofollow");
    expect(
      robotsTags.some((tag) => (tag.getAttribute("content") || "").includes("index, follow")),
    ).toBe(false);

    const descTags = Array.from(document.head.querySelectorAll("meta[name='description']"));
    expect(descTags).toHaveLength(1);
    expect(descTags[0].getAttribute("content")).toBe("Private site description");

    await act(async () => {
      root!.unmount();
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

  it("keeps pages bfcache-eligible by never registering window.onbeforeunload", async () => {
    window.onbeforeunload = null;
    window.sessionStorage.clear();
    const { default: Layout } = await import("../components/Layout");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          Layout,
          {
            title: "Home",
            sideBar: null,
            option: createLayoutOption(),
          } as any,
          React.createElement("main", null, "bfcache-check"),
        ),
      );
    });

    expect(window.onbeforeunload).toBeNull();
    expect(window.sessionStorage.getItem("saidHello")).toBe("true");

    await act(async () => {
      root.unmount();
    });
  });
});
