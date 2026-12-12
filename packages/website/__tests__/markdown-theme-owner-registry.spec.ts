// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { registerMarkdownThemeResourceState } from "../components/Layout/MarkdownThemeResources";
import {
  MARKDOWN_THEME_HOTFIX_URL,
  withMarkdownThemeAssetVersion,
} from "../utils/markdownTheme";

describe("markdown theme resource owner registry", () => {
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("keeps theme stylesheets enabled during page transitions while root owner remains active", () => {
    const lightHref = "/markdown-themes/vanblog-observatory-light-only.css";
    const darkHref = "/markdown-themes/vanblog-observatory-dark-only.css";

    const createLink = (attrs: Record<string, string>) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      for (const [k, v] of Object.entries(attrs)) {
        link.setAttribute(k, v);
      }
      document.head.appendChild(link);
      return link;
    };

    const lightLink = createLink({
      href: withMarkdownThemeAssetVersion(lightHref),
      "data-theme-for": "light",
      "data-vanblog-theme-link": "true",
    });
    const darkLink = createLink({
      href: withMarkdownThemeAssetVersion(darkHref),
      "data-theme-for": "dark",
      "data-vanblog-theme-link": "true",
    });
    const hotfixLink = createLink({
      href: withMarkdownThemeAssetVersion(MARKDOWN_THEME_HOTFIX_URL),
      "data-vanblog-theme-hotfix": "true",
    });

    const unregisterRoot = registerMarkdownThemeResourceState(document, {
      enabled: true,
      lightThemeUrl: lightHref,
      darkThemeUrl: darkHref,
    });
    const unregisterHome = registerMarkdownThemeResourceState(document, {
      enabled: true,
      lightThemeUrl: lightHref,
      darkThemeUrl: darkHref,
    });

    // Unmounting Home before Post mounts must not toggle stylesheets off while Root holds ownership.
    unregisterHome();

    expect(lightLink.disabled).toBe(false);
    expect(darkLink.disabled).toBe(false);
    expect(hotfixLink.disabled).toBe(false);
    expect(darkLink.hasAttribute("disabled")).toBe(false);

    unregisterRoot();

    expect(lightLink.disabled).toBe(true);
    expect(darkLink.disabled).toBe(true);
    expect(hotfixLink.disabled).toBe(true);
  });
});
