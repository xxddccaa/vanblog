// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN_MERMAID_FONT_FAMILY,
  getMermaidConfig as getSharedMermaidConfig,
  renderMermaidBlocks,
} from "@vanblog/markdown-plugins/mermaid-theme";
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

function computedStrokeWidth(element: Element): number | null {
  const styles = getComputedStyle(element);
  const raw = resolveCssVariables(
    styles.getPropertyValue("stroke-width").trim(),
    styles,
  ).trim();
  if (!raw || raw === "none") return null;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : null;
}

function computedStrokeDashArray(element: Element): number[] {
  const styles = getComputedStyle(element);
  const raw = resolveCssVariables(
    styles.getPropertyValue("stroke-dasharray").trim(),
    styles,
  ).trim();
  if (!raw || raw === "none") return [];
  return raw
    .split(/[\s,]+/)
    .map((value) => Number.parseFloat(value))
    .filter((value) => Number.isFinite(value) && value > 0);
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
let sanitizedErSvg = "";
let sanitizedClassSvg = "";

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
      "    C -.-> D[Dotted]",
      "    D ==> E[Thick]",
      "  end",
    ].join("\n"),
  );
  sanitizedFlowSvg = sanitizeDiagramSvg(flow.svg);

  mermaid.initialize(config);
  const sequence = await mermaid.render(
    "mermaid-contrast-sequence",
    [
      "sequenceDiagram",
      "  actor Alice",
      "  participant Bob",
      "  Alice->>Alice: Self call",
      "  Alice->>Bob: Hello",
      "  Note over Alice,Bob: Shared note",
      "  Bob-->>Alice: Reply",
    ].join("\n"),
  );
  sanitizedSequenceSvg = sanitizeDiagramSvg(sequence.svg);

  mermaid.initialize(config);
  const er = await mermaid.render(
    "mermaid-contrast-er",
    ["erDiagram", "  CUSTOMER ||--o{ ORDER : places"].join("\n"),
  );
  sanitizedErSvg = sanitizeDiagramSvg(er.svg);

  mermaid.initialize(config);
  const classDiagram = await mermaid.render(
    "mermaid-contrast-class",
    ["classDiagram", "  A o-- B", "  C *-- D"].join("\n"),
  );
  sanitizedClassSvg = sanitizeDiagramSvg(classDiagram.svg);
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

describe("rendered Mermaid block diagrams", () => {
  it("renders a block diagram when the document root has a circular reference", async () => {
    const root = document.documentElement;
    const fiberKey = "__reactFiber$test";
    Object.defineProperty(root, fiberKey, {
      configurable: true,
      enumerable: true,
      value: { stateNode: root },
    });

    try {
      mermaid.initialize({ ...getMermaidConfig("light"), startOnLoad: false });
      const { svg } = await mermaid.render(
        "mermaid-block-circular-root",
        [
          "block-beta",
          "  columns 3",
          '  input["Input"] validate["Validate"] output["Output"]',
          "  input --> validate",
          "  validate --> output",
        ].join("\n"),
      );
      const diagram = mountSanitizedSvg(sanitizeDiagramSvg(svg));
      const labels = Array.from(
        diagram.querySelectorAll(".block .node text"),
        (text) => text.textContent,
      );
      expect(labels).toEqual(["Input", "Validate", "Output"]);
      expect(diagram.querySelectorAll("path.flowchart-link")).toHaveLength(2);
    } finally {
      Reflect.deleteProperty(root, fiberKey);
      document.body.replaceChildren();
    }
  });
});

describe("rendered Mermaid dark contrast", () => {
  it("keeps sanitized flowchart clusters, nodes, labels, edge semantics, and markers at 4.5:1 or better", () => {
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
      const flowEdges = Array.from(
        svg.querySelectorAll<SVGPathElement>("path.flowchart-link"),
      );
      const solidNormalEdge = flowEdges.find(
        (candidate) =>
          !candidate.classList.contains("edge-pattern-dotted") &&
          !candidate.classList.contains("edge-pattern-dashed") &&
          !candidate.classList.contains("edge-thickness-thick"),
      );
      const dottedEdge = flowEdges.find((candidate) =>
        candidate.classList.contains("edge-pattern-dotted"),
      );
      const thickEdge = flowEdges.find((candidate) =>
        candidate.classList.contains("edge-thickness-thick"),
      );
      if (!solidNormalEdge || !dottedEdge || !thickEdge) {
        throw new Error("Missing rendered flowchart edge semantics");
      }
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
        "flowchart solid edge line on surface",
        solidNormalEdge,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "flowchart dotted edge line on surface",
        dottedEdge,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "flowchart thick edge line on surface",
        thickEdge,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "flowchart marker on surface",
        markerShape,
        "fill",
        palette,
      );

      const normalStrokeWidth = computedStrokeWidth(solidNormalEdge);
      const thickStrokeWidth = computedStrokeWidth(thickEdge);
      expect(
        normalStrokeWidth,
        `flowchart normal edge must have a stroke width (${palette.id})`,
      ).not.toBeNull();
      expect(
        thickStrokeWidth,
        `flowchart thick edge must have a stroke width (${palette.id})`,
      ).not.toBeNull();
      expect(
        normalStrokeWidth ?? 0,
        `flowchart normal edge stroke width (${palette.id})`,
      ).toBeGreaterThan(0);
      expect(
        thickStrokeWidth ?? 0,
        `flowchart thick edge must remain thicker than normal (${palette.id})`,
      ).toBeGreaterThan(normalStrokeWidth ?? 0);
      expect(
        computedStrokeDashArray(solidNormalEdge),
        `flowchart solid edge must remain solid (${palette.id})`,
      ).toEqual([]);
      expect(
        computedStrokeDashArray(dottedEdge).length,
        `flowchart dotted edge must remain dashed (${palette.id})`,
      ).toBeGreaterThan(0);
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
      const actorMan = queryElement<SVGGElement>(svg, "g.actor-man");
      const actorManLine = queryElement<SVGElement>(actorMan, "line");
      const actorManCircle = queryElement<SVGElement>(actorMan, "circle");
      const actorManLabel = queryElement<SVGElement>(actorMan, "text");
      const noteShape = queryElement<SVGElement>(svg, "rect.note");
      const noteLabel = queryElement<SVGElement>(svg, "text.noteText");
      const messageLine = queryElement<SVGElement>(svg, "line.messageLine0");
      const selfCallLine = queryElement<SVGElement>(svg, "path.messageLine0");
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
        "sequence actor-man line on surface",
        actorManLine,
        "stroke",
        palette,
      );
      assertContrast(
        "sequence actor-man circle border on fill",
        actorManCircle,
        "stroke",
        actorManCircle,
        "fill",
        palette,
      );
      assertContrast(
        "sequence actor-man text on fill",
        actorManLabel,
        "fill",
        actorManCircle,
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
        "sequence self-call line on surface",
        selfCallLine,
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
      expect(
        computedColor(actorManLabel, "stroke").alpha,
        `actor-man text must not receive the actor-man shape stroke (${palette.id})`,
      ).toBe(0);
    }
  });

  it("keeps sanitized ER relationship lines at 4.5:1 or better", () => {
    for (const palette of DARK_PALETTES) {
      applyPalette(palette);
      const svg = mountSanitizedSvg(sanitizedErSvg);

      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();

      const relationshipLine = queryElement<SVGElement>(
        svg,
        "path.relationshipLine",
      );
      expect(
        computedColor(relationshipLine, "fill").alpha,
        `ER relationship line must not be filled (${palette.id})`,
      ).toBe(0);
      assertContrastAgainstSurface(
        "ER relationship line on surface",
        relationshipLine,
        "stroke",
        palette,
      );
    }
  });

  it("keeps sanitized class-diagram aggregation hollow and composition solid at 4.5:1 or better", () => {
    for (const palette of DARK_PALETTES) {
      applyPalette(palette);
      const svg = mountSanitizedSvg(sanitizedClassSvg);

      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();

      const relationLines = Array.from(
        svg.querySelectorAll<SVGPathElement>("path.relation"),
      );
      if (relationLines.length < 2) {
        throw new Error("Missing rendered class-diagram relation lines");
      }
      const aggregationDiamond = queryElement<SVGElement>(
        svg,
        "marker.aggregation path",
      );
      const compositionDiamond = queryElement<SVGElement>(
        svg,
        "marker.composition path",
      );
      const aggregationFill = computedColor(aggregationDiamond, "fill");
      const compositionFill = computedColor(compositionDiamond, "fill");

      const surfaceHex = parseColor(palette.tokens.surface).hex;
      expect(
        aggregationFill.alpha,
        `class-diagram aggregation marker must be filled with surface background (${palette.id})`,
      ).toBe(1);
      expect(
        aggregationFill.hex,
        `class-diagram aggregation marker must match surface fill so crossing edges do not bleed through (${palette.id})`,
      ).toBe(surfaceHex);
      expect(
        compositionFill.alpha,
        `class-diagram composition marker must remain solid (${palette.id})`,
      ).toBe(1);
      assertContrastAgainstSurface(
        "class-diagram aggregation diamond stroke on surface",
        aggregationDiamond,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "class-diagram composition diamond stroke on surface",
        compositionDiamond,
        "stroke",
        palette,
      );
      assertContrastAgainstSurface(
        "class-diagram composition diamond fill on surface",
        compositionDiamond,
        "fill",
        palette,
      );
      for (const relationLine of relationLines) {
        assertContrastAgainstSurface(
          "class-diagram relation line on surface",
          relationLine,
          "stroke",
          palette,
        );
      }
    }
  });
});

describe("sanitized Mermaid flowchart presentation", () => {
  it("keeps the diagram's amber node colors isolated from the following dark diagram", async () => {
    const markdown = document.createElement("div");
    markdown.innerHTML = '<pre><code class="language-mermaid"></code></pre>'.repeat(2);
    const [amber, plain] = markdown.querySelectorAll("code");
    const source = "flowchart LR\n  A[Warm colors] -->|Next| B[Amber palette]";
    amber.textContent = [
      '%%{init: {"theme":"base","themeVariables":{"primaryColor":"#fef3c7","primaryTextColor":"#78350f"}}}%%',
      source,
    ].join("\n");
    plain.textContent = source;

    await renderMermaidBlocks(markdown, "dark", {
      loadMermaid: async () => mermaid,
      getConfig: getMermaidConfig,
    });

    const [amberSvg, plainSvg] = markdown.querySelectorAll("svg.flowchart");
    const nodeColors = (svg: Element) => [
      computedColor(queryElement(svg, ".node > rect"), "fill").hex,
      computedColor(queryElement(svg, ".node .label text"), "fill").hex,
    ];
    expect(nodeColors(amberSvg)).toEqual(["#fef3c7", "#78350f"]);
    expect(nodeColors(plainSvg)).toEqual(["#1f2020", "#f1f5f9"]);
  });

  it.each(["light", "dark"] as const)(
    "keeps node and subgraph labels readable without page CSS in %s mode",
    async (mode) => {
      const markdown = document.createElement("div");
      markdown.innerHTML = '<pre><code class="language-mermaid"></code></pre>';
      queryElement(markdown, "code").textContent = [
        "flowchart LR",
        '  subgraph Browser["Browser control panel"]',
        '    A["Signed-in browser"] <--> B["Developer tools"]',
        "  end",
        '  B -.->|command| C["Local client<br/>and output"]',
      ].join("\n");

      await renderMermaidBlocks(markdown, mode, {
        loadMermaid: async () => mermaid,
        getConfig: (theme) =>
          getSharedMermaidConfig(theme, {
            startOnLoad: false,
            fontFamily: ADMIN_MERMAID_FONT_FAMILY,
          }),
      });

      const svg = queryElement<SVGSVGElement>(markdown, ".bytemd-mermaid svg.flowchart");
      expect(svg.querySelector("style")).toBeNull();
      expect(svg.hasAttribute("data-vb-mermaid-styled")).toBe(true);
      const nodeLabels = svg.querySelectorAll<SVGTextElement>(".node .label text");
      expect(nodeLabels).toHaveLength(3);
      expect(Array.from(nodeLabels, (label) => label.style.textAnchor))
        .toEqual(["middle", "middle", "middle"]);
      const normalizeFont = (family: string) => family.replace(/["'\s]/g, "");
      expect(normalizeFont(svg.style.fontFamily)).toBe(normalizeFont(ADMIN_MERMAID_FONT_FAMILY));
      expect(svg.style.fontSize).toBe("16px");

      for (const [label, shape] of [
        [".node .label text", ".node > rect"],
        [".cluster-label text", ".cluster > rect"],
      ]) {
        const ink = computedColor(queryElement(svg, label), "fill");
        const background = computedColor(queryElement(svg, shape), "fill");
        expect(getRawContrastRatio(ink.hex, background.hex), shape)
          .toBeGreaterThanOrEqual(MIN_DIAGRAM_CONTRAST);
      }
      const edge = queryElement<SVGPathElement>(svg, ".flowchart-link.edge-pattern-dotted");
      expect(computedColor(edge, "fill").alpha).toBe(0);
      expect(computedStrokeDashArray(edge)).not.toHaveLength(0);
      expect(computedColor(queryElement(svg, 'marker[id$="-pointEnd"] path'), "fill"))
        .toEqual(computedColor(edge, "stroke"));
    },
  );
});
