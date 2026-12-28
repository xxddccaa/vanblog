// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DARK_PALETTES,
  getPaletteCssVars,
  getRawContrastRatio,
  type PaletteDefinition,
} from "@vanblog/style-engine";
import mermaid from "mermaid";
import { getMermaidConfig } from "../components/Markdown/mermaidTheme";
import { sanitizeDiagramSvg } from "../components/Markdown/sanitize";

const MIN_DIAGRAM_CONTRAST = 4.5;

function readDarkMermaidFallbackCss(): string {
  const css = readFileSync(
    new URL("../styles/github-markdown.css", import.meta.url),
    "utf8",
  );
  const start = css.indexOf("/* Dark Mermaid fallback:");
  const end = css.indexOf(".markdown-body .vb-mermaid-toolbar", start);
  if (start < 0 || end < 0) {
    throw new Error("Dark Mermaid fallback block not found");
  }
  return css.slice(start, end);
}

const DARK_MERMAID_FALLBACK_CSS = readDarkMermaidFallbackCss();

type ParsedColor = { hex: string; alpha: number };

function parseColor(value: string): ParsedColor {
  const normalized = value.trim().toLowerCase();
  if (normalized === "none" || normalized === "transparent") {
    return { hex: "#000000", alpha: 0 };
  }
  if (/^#[0-9a-f]{6}$/.test(normalized)) {
    return { hex: normalized, alpha: 1 };
  }
  if (/^#[0-9a-f]{3}$/.test(normalized)) {
    return {
      hex: `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`,
      alpha: 1,
    };
  }
  const rgb = normalized.match(
    /^rgba?\(\s*([\d.]+)(?:[,\s]+)([\d.]+)(?:[,\s]+)([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (rgb) {
    const alpha = rgb[4]
      ? rgb[4].endsWith("%")
        ? Number.parseFloat(rgb[4]) / 100
        : Number.parseFloat(rgb[4])
      : 1;
    return {
      hex: `#${rgb
        .slice(1, 4)
        .map((channel) =>
          Math.max(0, Math.min(255, Math.round(Number(channel))))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`,
      alpha,
    };
  }
  throw new Error(`Unsupported color value: ${value}`);
}

function resolveCssVariables(
  value: string,
  styles: CSSStyleDeclaration,
): string {
  let resolved = value.trim();
  for (let depth = 0; depth < 12 && resolved.includes("var("); depth += 1) {
    const next = resolved.replace(
      /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)/g,
      (_match, name: string, fallback?: string) => {
        const candidate = styles.getPropertyValue(name).trim();
        if (candidate && candidate !== "initial") return candidate;
        if (fallback) return fallback.trim();
        throw new Error(`Unresolved CSS variable ${name} in ${value}`);
      },
    );
    if (next === resolved) break;
    resolved = next;
  }
  if (resolved.includes("var(")) {
    throw new Error(`Could not resolve CSS value: ${value}`);
  }
  return resolved;
}

function computedColor(
  element: Element,
  property: "fill" | "stroke",
): ParsedColor {
  const styles = getComputedStyle(element);
  const raw = styles.getPropertyValue(property).trim() || "none";
  return parseColor(resolveCssVariables(raw, styles));
}

function queryElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing rendered Mermaid element: ${selector}`);
  }
  return element;
}

function applyPalette(palette: PaletteDefinition) {
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.className = "dark";
  document.documentElement.dataset.theme = "dark";

  const variables = Object.entries(getPaletteCssVars(palette.tokens))
    .map(([name, value]) => `  ${name}: ${value};`)
    .join("\n");
  const style = document.createElement("style");
  style.textContent = `html.dark {\n${variables}\n}\n${DARK_MERMAID_FALLBACK_CSS}`;
  document.head.appendChild(style);
}

function mountSanitizedSvg(sanitizedSvg: string): SVGSVGElement {
  const markdown = document.createElement("div");
  markdown.className = "markdown-body";
  const wrapper = document.createElement("div");
  wrapper.className = "mermaid";
  wrapper.innerHTML = sanitizedSvg;
  markdown.appendChild(wrapper);
  document.body.appendChild(markdown);
  return queryElement<SVGSVGElement>(wrapper, "svg");
}

function removeDisconnectedStyleSheets() {
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode;
    if (owner && !owner.isConnected) {
      document.body.appendChild(owner);
      document.body.removeChild(owner);
    }
  }
}

function assertContrast(
  label: string,
  foreground: Element,
  foregroundProperty: "fill" | "stroke",
  background: Element,
  backgroundProperty: "fill" | "stroke",
  palette: PaletteDefinition,
) {
  const foregroundColor = computedColor(foreground, foregroundProperty);
  const backgroundColor = computedColor(background, backgroundProperty);
  expect(
    foregroundColor.alpha,
    `${label} foreground must be opaque (${palette.id})`,
  ).toBe(1);
  expect(
    backgroundColor.alpha,
    `${label} background must be opaque (${palette.id})`,
  ).toBe(1);
  const ratio = getRawContrastRatio(foregroundColor.hex, backgroundColor.hex);
  expect(
    ratio,
    `${label} (${palette.id}): ${foregroundColor.hex} on ${backgroundColor.hex}`,
  ).toBeGreaterThanOrEqual(MIN_DIAGRAM_CONTRAST);
}

function assertContrastAgainstSurface(
  label: string,
  foreground: Element,
  foregroundProperty: "fill" | "stroke",
  palette: PaletteDefinition,
) {
  const foregroundColor = computedColor(foreground, foregroundProperty);
  expect(
    foregroundColor.alpha,
    `${label} foreground must be opaque (${palette.id})`,
  ).toBe(1);
  const surface = parseColor(palette.tokens.surface).hex;
  const ratio = getRawContrastRatio(foregroundColor.hex, surface);
  expect(
    ratio,
    `${label} (${palette.id}): ${foregroundColor.hex} on ${surface}`,
  ).toBeGreaterThanOrEqual(MIN_DIAGRAM_CONTRAST);
}

let sanitizedFlowSvg = "";
let sanitizedSequenceSvg = "";

beforeAll(async () => {
  Object.defineProperty(globalThis, "btoa", {
    configurable: true,
    writable: true,
    value: (input: string) => Buffer.from(String(input), "latin1").toString("base64"),
  });
  if (typeof window !== "undefined") {
    Object.defineProperty(window, "btoa", {
      configurable: true,
      writable: true,
      value: (input: string) =>
        Buffer.from(String(input), "latin1").toString("base64"),
    });
  }
  if (typeof CSSStyleSheet !== "undefined" && !CSSStyleSheet.prototype.replaceSync) {
    CSSStyleSheet.prototype.replaceSync = () => {};
  }
  if (typeof window.requestAnimationFrame !== "function") {
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      writable: true,
      value: (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(Date.now()), 0),
    });
  }
  if (typeof window.cancelAnimationFrame !== "function") {
    Object.defineProperty(window, "cancelAnimationFrame", {
      configurable: true,
      writable: true,
      value: (handle: number) => window.clearTimeout(handle),
    });
  }
  const emptyRect = () => ({
    x: 0,
    y: 0,
    width: 120,
    height: 20,
    top: 0,
    right: 120,
    bottom: 20,
    left: 0,
    toJSON: () => ({}),
  });
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: emptyRect,
  });
  Object.defineProperty(SVGElement.prototype, "getComputedTextLength", {
    configurable: true,
    value: () => 100,
  });
  Object.defineProperty(Element.prototype, "getBoundingClientRect", {
    configurable: true,
    value: emptyRect,
  });

  const config = { ...getMermaidConfig("dark"), startOnLoad: false };
  mermaid.initialize(config);
  const flow = await mermaid.render(
    "mermaid-contrast-flow",
    [
      "graph TD",
      "  A[Start] -->|edge label| B[Inside]",
      "  subgraph SG[Subgraph title]",
      "    B --> C[Done]",
      "  end",
    ].join("\n"),
  );
  sanitizedFlowSvg = sanitizeDiagramSvg(flow.svg);

  mermaid.initialize(config);
  const sequence = await mermaid.render(
    "mermaid-contrast-sequence",
    [
      "sequenceDiagram",
      "  participant A as Alice",
      "  participant B as Bob",
      "  A->>B: Hello",
      "  Note over A,B: Shared note",
      "  B-->>A: Reply",
    ].join("\n"),
  );
  sanitizedSequenceSvg = sanitizeDiagramSvg(sequence.svg);
  removeDisconnectedStyleSheets();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

afterAll(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.className = "";
  delete document.documentElement.dataset.theme;
});

describe("rendered Mermaid dark contrast", () => {
  it("keeps sanitized flowchart clusters, nodes, labels, edges, and markers at 4.5:1 or better", () => {
    for (const palette of DARK_PALETTES) {
      applyPalette(palette);
      const svg = mountSanitizedSvg(sanitizedFlowSvg);

      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();

      const clusterShape = queryElement<SVGElement>(svg, "g.cluster > rect");
      const clusterLabelBackground = queryElement<SVGElement>(
        svg,
        "g.cluster-label rect.background",
      );
      const clusterLabel = queryElement<SVGElement>(svg, "g.cluster-label text");
      const nodeShape = queryElement<SVGElement>(svg, "g.node > rect");
      const nodeLabel = queryElement<SVGElement>(svg, "g.node text");
      const edge = queryElement<SVGElement>(svg, "path.flowchart-link");
      const markerShape = queryElement<SVGElement>(
        svg,
        "marker path, marker polygon, marker circle",
      );
      const edgeLabelGroup = Array.from(
        svg.querySelectorAll<SVGGElement>("g.edgeLabel"),
      ).find((group) => group.querySelector("text")?.textContent?.trim());
      if (!edgeLabelGroup) {
        throw new Error("Missing rendered flowchart edge label");
      }
      const edgeLabelBackground = queryElement<SVGElement>(
        edgeLabelGroup,
        "rect.background",
      );
      const edgeLabelText = queryElement<SVGElement>(edgeLabelGroup, "text");

      assertContrast(
        "cluster border on fill",
        clusterShape,
        "stroke",
        clusterShape,
        "fill",
        palette,
      );
      assertContrast(
        "cluster title on label background",
        clusterLabel,
        "fill",
        clusterLabelBackground,
        "fill",
        palette,
      );
      assertContrast(
        "node border on fill",
        nodeShape,
        "stroke",
        nodeShape,
        "fill",
        palette,
      );
      assertContrast(
        "node text on fill",
        nodeLabel,
        "fill",
        nodeShape,
        "fill",
        palette,
      );
      assertContrast(
        "edge label text on background",
        edgeLabelText,
        "fill",
        edgeLabelBackground,
        "fill",
        palette,
      );
      assertContrastAgainstSurface(
        "flowchart edge line on surface",
        edge,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "flowchart marker on surface",
        markerShape,
        "fill",
        palette,
      );
    }
  });

  it("keeps sanitized sequence actors and notes separated from shape styling at 4.5:1 or better", () => {
    for (const palette of DARK_PALETTES) {
      applyPalette(palette);
      const svg = mountSanitizedSvg(sanitizedSequenceSvg);

      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();

      const actorShape = queryElement<SVGElement>(
        svg,
        "rect.actor.actor-top",
      );
      const actorLabel = queryElement<SVGElement>(svg, "text.actor.actor-box");
      const noteShape = queryElement<SVGElement>(svg, "rect.note");
      const noteLabel = queryElement<SVGElement>(svg, "text.noteText");
      const messageLine = queryElement<SVGElement>(svg, "line.messageLine0");
      const markerShape = queryElement<SVGElement>(svg, "marker path");

      assertContrast(
        "actor border on fill",
        actorShape,
        "stroke",
        actorShape,
        "fill",
        palette,
      );
      assertContrast(
        "actor text on fill",
        actorLabel,
        "fill",
        actorShape,
        "fill",
        palette,
      );
      assertContrast(
        "note border on fill",
        noteShape,
        "stroke",
        noteShape,
        "fill",
        palette,
      );
      assertContrast(
        "note text on fill",
        noteLabel,
        "fill",
        noteShape,
        "fill",
        palette,
      );
      assertContrastAgainstSurface(
        "sequence message line on surface",
        messageLine,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "sequence marker on surface",
        markerShape,
        "fill",
        palette,
      );

      expect(
        computedColor(actorLabel, "stroke").alpha,
        `actor text must not receive the actor shape stroke (${palette.id})`,
      ).toBe(0);
      expect(
        computedColor(noteLabel, "stroke").alpha,
        `note text must not receive the note shape stroke (${palette.id})`,
      ).toBe(0);
    }
  });
});
