import React from "react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DARK_PALETTES,
  getPaletteCssVars,
  getRawContrastRatio,
} from "@vanblog/style-engine";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { describe, expect, it } from "vitest";
import TopPinIcon from "../components/TopPinIcon";

const read = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), "utf8");

const PALETTE_CLASS_PATTERN =
  /\b(?:bg|text|border|divide)-(?:gray|blue|purple|emerald|amber|slate)-/;
const require = createRequire(import.meta.url);

async function compileTailwindForComponents(): Promise<string> {
  const tailwindConfig = require("../tailwind.config.js");
  const result = await postcss([
    tailwindcss({
      ...tailwindConfig,
      content: [
        {
          raw: read("../components/TopPinIcon/index.tsx"),
          extension: "tsx",
        },
        {
          raw: read("../components/NavBarMobile/index.tsx"),
          extension: "tsx",
        },
        {
          raw: read("../components/NavBar/index.tsx"),
          extension: "tsx",
        },
      ],
    }),
  ]).process(read("../styles/globals.css"), { from: undefined });
  return result.css;
}

describe("wave 2 visual polish", () => {
  it("renders the pinned badge as a compact, non-interactive semantic pill", () => {
    const html = renderToStaticMarkup(React.createElement(TopPinIcon));

    expect(html).toContain('data-vb-pin-badge="true"');
    expect(html).toContain("\u7f6e\u9876");
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("absolute");
    expect(html).toContain("rounded-vb-pill");
    expect(html).toContain(
      "rounded-vb-pill border border-vb-accent/[0.35] bg-vb-accent-soft",
    );
    expect(html).toContain("bg-vb-accent-soft");
    expect(html).toContain("text-vb-accent");
    expect(html).not.toContain("border-vb-accent/35");
    expect(html).toContain("border-vb-accent/[0.35]");
    expect(
      Object.prototype.hasOwnProperty.call(
        getPaletteCssVars(DARK_PALETTES[0].tokens),
        "--vb-color-accent-rgb",
      ),
    ).toBe(true);
    expect(html).not.toContain("rotate-45");
    expect(html).not.toContain("<svg");

    const inlineHtml = renderToStaticMarkup(React.createElement(TopPinIcon, { inline: true }));
    expect(inlineHtml).toContain('data-vb-pin-badge="true"');
    expect(inlineHtml).not.toContain("absolute");
    expect(inlineHtml).toContain("rounded-vb-pill border border-vb-accent/[0.35] bg-vb-accent-soft");
    expect(inlineHtml).toContain("font-semibold");
    expect(inlineHtml).toContain("tracking-[0.08em]");
  });

  it("generates the arbitrary-opacity border and semantic active hover overrides", async () => {
    const css = await compileTailwindForComponents();
    const pinRuleIndex = css.indexOf(".border-vb-accent\\/\\[0\\.35\\]");
    expect(pinRuleIndex).toBeGreaterThanOrEqual(0);
    expect(css.slice(pinRuleIndex, pinRuleIndex + 150)).toMatch(
      /border-color:\s*rgb\(var\(--vb-color-accent-rgb\)\s*\/\s*0?\.35\)/,
    );

    const sidebarHoverIndex = css.indexOf(".side-bar-item:hover");
    const activeHoverIndex = css.indexOf(
      ".hover\\:bg-vb-surface-muted:hover",
    );
    const activeTextHoverIndex = css.indexOf(".hover\\:text-vb-accent:hover");
    expect(sidebarHoverIndex).toBeGreaterThanOrEqual(0);
    expect(activeHoverIndex).toBeGreaterThan(sidebarHoverIndex);
    expect(activeTextHoverIndex).toBeGreaterThanOrEqual(0);
  });

  it("uses semantic tokens and avoids fixed modal width in SearchCard", () => {
    const source = read("../components/SearchCard/index.tsx");

    expect(source).not.toContain("minWidth: 320");
    expect(source).not.toMatch(PALETTE_CLASS_PATTERN);
    expect(source).not.toContain("dark:");
    expect(source).toContain("rounded-vb-md");
    expect(source).toContain("shadow-vb-card");
    expect(source).toContain("bg-vb-accent-soft");
    expect(source).toContain("focus-visible:outline-vb-accent");
  });

  it("uses an accessible search button trigger in NavBar", () => {
    const source = read("../components/NavBar/index.tsx");

    expect(source).toMatch(
      /<button\s+type="button"\s+onClick=\{\(\) => \{\s*setShowSearch\(true\);\s*\}\}\s+title="\u641c\u7d22"\s+aria-label="\u641c\u7d22"/,
    );
    expect(source).toMatch(
      /aria-label="\u641c\u7d22"[\s\S]*?text-vb-ink-secondary[\s\S]*?<svg[^>]*fill="currentColor"/,
    );
    expect(source).toContain("group-hover:text-vb-ink");
    expect(source).toContain("focus-visible:outline-vb-accent");
    for (const palette of DARK_PALETTES) {
      expect(
        getRawContrastRatio(palette.tokens.inkSecondary, palette.tokens.headerBg),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("removes hardcoded palette utilities from mobile navigation and article lists", () => {
    for (const file of [
      "../components/NavBarMobile/index.tsx",
      "../components/ArticleList/index.tsx",
    ]) {
      const source = read(file);
      expect(source).not.toMatch(PALETTE_CLASS_PATTERN);
      expect(source).not.toContain("dark:");
      expect(source).toContain("focus-visible:outline-vb-accent");
    }

    const mobileNavSource = read("../components/NavBarMobile/index.tsx");
    expect(mobileNavSource).toContain(
      "bg-vb-accent-soft font-semibold text-vb-accent hover:bg-vb-surface-muted hover:text-vb-accent",
    );
    for (const palette of DARK_PALETTES) {
      expect(
        getRawContrastRatio(palette.tokens.accent, palette.tokens.surfaceMuted),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("styles the sidebar with semantic tokens and focus-visible outlines", () => {
    const css = read("../styles/side-bar.css");

    expect(css).toContain("var(--vb-color-surface");
    expect(css).toContain("var(--vb-color-ink-secondary");
    expect(css).toContain("outline: 2px solid var(--vb-color-accent");
    for (const legacyColor of ["#373a47", "#a90000", "#bdc3c7", "#b8b7ad", "#00000026"]) {
      expect(css).not.toContain(legacyColor);
    }
  });

  it("clamps HTML preview summaries to two lines and uses design-system surfaces and radii", () => {
    const css = read("../styles/html-preview.css");
    expect(css).not.toContain("surface-subtle");

    const root = postcss.parse(css);
    const collect = (selectorFragment: string, excludeFragment?: string) => {
      const declarations = new Map<string, string>();
      root.walkRules((rule) => {
        const matches = rule.selectors.some(
          (selector) =>
            selector.includes(selectorFragment) &&
            (!excludeFragment || !selector.includes(excludeFragment)),
        );
        if (!matches) return;
        rule.walkDecls((decl) => {
          declarations.set(decl.prop, decl.value);
        });
      });
      return declarations;
    };

    const summaryText = collect(".vb-html-preview-summary-text");
    expect(summaryText.get("-webkit-line-clamp")).toBe("2");
    expect(summaryText.get("white-space")).toBe("normal");
    expect(summaryText.get("color")).toContain("var(--vb-color-ink-secondary");

    const card = collect(".vb-html-preview-card", "--fullscreen");
    expect(card.get("border-radius")).toContain("var(--vb-radius-lg");
    expect(card.get("background")).toContain("var(--vb-color-surface");
    expect(card.get("box-shadow")).toContain("var(--vb-shadow");

    const toolbar = collect(".vb-html-preview-toolbar");
    expect(toolbar.get("background")).toContain("var(--vb-color-surface-muted");
    expect(toolbar.get("border-bottom")).toContain("var(--vb-color-border-rgb");
  });

  it("defines a dark Mermaid SVG fallback for nodes, clusters, edges, labels, and markers", () => {
    const css = read("../styles/github-markdown.css");

    expect(css).toContain("Dark Mermaid fallback");
    expect(css).toContain(".dark .markdown-body :is(.mermaid, .bytemd-mermaid) svg");
    expect(css).toContain("--vb-mermaid-node-fill: var(--vb-color-surface-muted");
    expect(css).toContain("--vb-mermaid-node-text: var(--vb-color-ink");
    expect(css).toContain("--vb-mermaid-node-border: var(--vb-color-accent");
    expect(css).toContain("--vb-mermaid-edge-label-fill: var(--vb-color-surface");
    expect(css).toContain(":is(.node > rect");
    expect(css).toContain("rect.actor");
    expect(css).toContain(":is(.cluster > rect");
    expect(css).toContain("rect.note");
    expect(css).toContain(":is(.edgeLabel rect");
    expect(css).toContain("marker polygon");
    expect(css).toContain("marker path");
  });
});
