// @vitest-environment jsdom
import { compileStyleConfig, DEFAULT_STYLE_CONFIG } from "@vanblog/style-engine";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPresetBootBundles,
  buildSinglePresetBootBundle,
  VISITOR_PRESET_BUNDLE_STORAGE_KEY,
} from "../utils/presetBootBundles";
import {
  getThemePreferenceFromCookie,
  getThemeBootstrapScript,
  getThemeSnapshot,
  normalizeThemePreference,
  resolveDocumentTheme,
} from "../utils/themeBoot";

describe("theme boot", () => {
  afterEach(() => {
    window.localStorage.clear();
    document.cookie = "theme=; path=/; max-age=0";
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
    for (const attr of Array.from(document.documentElement.attributes)) {
      if (attr.name.startsWith("data-")) {
        document.documentElement.removeAttribute(attr.name);
      }
    }
  });
  it("prefers the persisted theme over the site default", () => {
    expect(
      resolveDocumentTheme({
        defaultTheme: "light",
        preferredTheme: "dark",
      }),
    ).toBe("dark");
  });

  it("falls back to the site default before hydration", () => {
    expect(
      getThemeSnapshot({
        defaultTheme: "dark",
        preferredTheme: null,
      }),
    ).toMatchObject({
      className: "dark",
      dataTheme: "dark",
      colorScheme: "dark",
      bodyClassName: "dark",
      bodyDataTheme: "dark",
    });
  });

  it("normalizes legacy auto preferences to dark", () => {
    expect(normalizeThemePreference("auto")).toBe("dark");
    expect(getThemePreferenceFromCookie("theme=auto; locale=zh-CN")).toBe("dark");
  });

  it("embeds the provided default theme into the bootstrap script without system-theme branching", () => {
    const script = getThemeBootstrapScript("light");

    expect(script).toContain('var DEFAULT_THEME="light"');
    expect(script).not.toContain("matchMedia");
  });

  it("supports custom first-paint background colors", () => {
    const snapshot = getThemeSnapshot({
      defaultTheme: "dark",
      lightBackground: "#f5fbff",
      darkBackground: "#0f2338",
    });
    const script = getThemeBootstrapScript("dark", {
      lightBackground: "#f5fbff",
      darkBackground: "#0f2338",
    });

    expect(snapshot.backgroundColor).toBe("#0f2338");
    expect(script).toContain('var LIGHT_BG="#f5fbff"');
    expect(script).toContain('var DARK_BG="#0f2338"');
  });

  it("forces the site default theme when visitorSwitch is locked", () => {
    const lockedScript = getThemeBootstrapScript("dark", {
      visitorSwitch: "locked",
    });
    const unlockedScript = getThemeBootstrapScript("dark", {
      visitorSwitch: "light-dark",
    });

    expect(lockedScript).toContain('var VISITOR_SWITCH="locked"');
    expect(unlockedScript).toContain('var VISITOR_SWITCH="light-dark"');
    expect(lockedScript).toContain('VISITOR_SWITCH==="locked"?(normalizeTheme(DEFAULT_THEME)||"dark")');
  });

  it("applies stored visitor preset tokens, data attributes, and background before first paint in presets mode", () => {
    const compiledDefault = compileStyleConfig(DEFAULT_STYLE_CONFIG);
    const styleEl = document.createElement("style");
    styleEl.id = "vanblog-style-tokens";
    styleEl.textContent = compiledDefault.cssText;
    document.head.appendChild(styleEl);

    window.localStorage.setItem("vb_visitor_preset", "geek-terminal");

    const script = getThemeBootstrapScript("light", {
      lightBackground: compiledDefault.lightTokens.bg,
      darkBackground: compiledDefault.darkTokens.bg,
      visitorSwitch: "presets",
      presetBootBundles: buildPresetBootBundles(),
    });

    new Function(script)();

    expect(styleEl.textContent).toContain("--vb-color-bg: #060807;");
    expect(document.documentElement.dataset.vbPreset).toBe("geek-terminal");
    expect(document.documentElement.dataset.vbNavbarStyle).toBe("solid");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.backgroundColor).toBe("rgb(6, 8, 7)");
  });

  it("ignores vb_visitor_preset when visitorSwitch is locked or light-dark", () => {
    const compiledDefault = compileStyleConfig(DEFAULT_STYLE_CONFIG);
    for (const mode of ["locked", "light-dark"] as const) {
      window.localStorage.clear();
      document.cookie = "theme=; path=/; max-age=0";
      document.head.innerHTML = "";
      const styleEl = document.createElement("style");
      styleEl.id = "vanblog-style-tokens";
      styleEl.textContent = compiledDefault.cssText;
      document.head.appendChild(styleEl);
      document.documentElement.setAttribute("data-vb-preset", "observatory");

      window.localStorage.setItem("vb_visitor_preset", "geek-terminal");

      const script = getThemeBootstrapScript("light", {
        lightBackground: compiledDefault.lightTokens.bg,
        darkBackground: compiledDefault.darkTokens.bg,
        visitorSwitch: mode,
        presetBootBundles: buildPresetBootBundles(),
      });

      new Function(script)();

      expect(styleEl.textContent).toBe(compiledDefault.cssText);
      expect(document.documentElement.dataset.vbPreset).toBe("observatory");
      expect(document.documentElement.classList.contains("light")).toBe(true);
    }
  });
});

describe("cached single-preset boot optimization", () => {
  afterEach(() => {
    window.localStorage.clear();
    document.cookie = "theme=; path=/; max-age=0";
    document.head.innerHTML = "";
    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
    for (const attr of Array.from(document.documentElement.attributes)) {
      if (attr.name.startsWith("data-")) {
        document.documentElement.removeAttribute(attr.name);
      }
    }
  });

  it("memoizes buildPresetBootBundles across calls", () => {
    const first = buildPresetBootBundles();
    const second = buildPresetBootBundles();
    expect(first).toBe(second);
  });

  it("applies the cached localStorage preset bundle without embedding 19 presets into head", () => {
    const compiledDefault = compileStyleConfig(DEFAULT_STYLE_CONFIG, { skipContrastAudit: true });
    const styleEl = document.createElement("style");
    styleEl.id = "vanblog-style-tokens";
    styleEl.textContent = compiledDefault.cssText;
    document.head.appendChild(styleEl);

    const singleBundle = buildSinglePresetBootBundle("geek-terminal");
    expect(singleBundle).toBeTruthy();
    window.localStorage.setItem("vb_visitor_preset", "geek-terminal");
    window.localStorage.setItem(VISITOR_PRESET_BUNDLE_STORAGE_KEY, JSON.stringify(singleBundle));

    const script = getThemeBootstrapScript("light", {
      lightBackground: compiledDefault.lightTokens.bg,
      darkBackground: compiledDefault.darkTokens.bg,
      visitorSwitch: "presets",
    });

    expect(script.length).toBeLessThan(3500);
    new Function(script)();

    expect(styleEl.textContent).toContain("--vb-color-bg: #060807;");
    expect(document.documentElement.dataset.vbPreset).toBe("geek-terminal");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
