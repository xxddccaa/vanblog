import { getRawContrastRatio, normalizeHexColor } from '@vanblog/style-engine';

const STYLE_PROPERTIES = [
  'alignment-baseline',
  'background-color',
  'clip-path',
  'color',
  'display',
  'dominant-baseline',
  'fill',
  'fill-opacity',
  'fill-rule',
  'filter',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'marker-end',
  'marker-mid',
  'marker-start',
  'opacity',
  'paint-order',
  'rx',
  'ry',
  'shape-rendering',
  'stop-color',
  'stop-opacity',
  'stroke',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'text-anchor',
  'text-decoration-line',
  'transform',
  'transform-origin',
  'visibility',
];

const REFERENCE_PROPERTIES = new Set([
  'clip-path',
  'fill',
  'filter',
  'marker-end',
  'marker-mid',
  'marker-start',
  'stroke',
]);
const INLINE_STYLE_KEY = 'data-vb-mermaid-style-index';
const STAGE_SELECTOR = '[data-vb-mermaid-style-stage] > svg';
const MIN_LABEL_CONTRAST = 4.5;
const NODE_SHAPES = ':is(rect, polygon, circle, ellipse, path)';

type StyleValues = ReadonlyArray<readonly [name: string, value: string, priority: string]>;

function readPresentationStyles(
  style: CSSStyleDeclaration,
  localIds: Set<string>,
  properties: Iterable<string> = STYLE_PROPERTIES,
): StyleValues {
  return Array.from(properties).flatMap((name) => {
    const value = style.getPropertyValue(name).trim();
    if (!value || /[<\\;]/.test(value)) return [];
    if (/\b(?:url|var|attr|env)\s*\(/i.test(value)) {
      const fragment = value.match(/^url\(\s*['"]?#([\w:.-]+)['"]?\s*\)$/i)?.[1];
      if (!fragment || !REFERENCE_PROPERTIES.has(name) || !localIds.has(fragment)) return [];
    }
    return [[name, value, style.getPropertyPriority(name)] as const];
  });
}

function setIntrinsicSize(svg: SVGSVGElement) {
  const bounds = svg
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (bounds?.length !== 4 || !bounds.every(Number.isFinite)) return;
  const [, , width, height] = bounds;
  if (width <= 0 || height <= 0) return;

  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.setProperty('--vb-mermaid-intrinsic-width', `${width}px`);
}

function parsePaint(value: string | null): { hex: string; alpha: number } | null {
  const rgb = value?.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/);
  if (!rgb) {
    const hex = normalizeHexColor(value);
    return hex ? { hex, alpha: 1 } : null;
  }
  const hex = `#${rgb
    .slice(1, 4)
    .map((value) => Number(value).toString(16).padStart(2, '0'))
    .join('')}`;
  return { hex, alpha: Number(rgb[4] ?? 1) };
}

function readFill(node: Element, view: Window): ReturnType<typeof parsePaint> {
  const style = view.getComputedStyle(node);
  const fill = style.getPropertyValue('fill') || node.getAttribute('fill');
  if (!fill && node.parentElement?.namespaceURI === node.namespaceURI) {
    return readFill(node.parentElement, view);
  }
  return parsePaint(fill?.toLowerCase() === 'currentcolor' ? style.color : fill);
}

function contrastingInk(background: string): string {
  const dark = getRawContrastRatio('#0f172a', background);
  const light = getRawContrastRatio('#f8fafc', background);
  if (Math.max(dark, light) >= MIN_LABEL_CONTRAST) {
    return dark >= light ? '#0f172a' : '#f8fafc';
  }
  return getRawContrastRatio('#000000', background) >= getRawContrastRatio('#ffffff', background)
    ? '#000000'
    : '#ffffff';
}

function findLabelBackdrop(label: SVGTextElement): SVGElement | null {
  const group =
    label.closest('.cluster, .node, .timeline-node, .branchLabel') ?? label.parentElement;
  if (!group) return null;
  if (group.matches('.branchLabel')) {
    const previous = group.previousElementSibling;
    return previous?.matches('rect.branchLabelBkg') ? (previous as SVGRectElement) : null;
  }
  if (group.matches('.timeline-node')) return group.querySelector('path.node-bkg');
  if (group.matches('.node')) {
    return (
      group.querySelector(
        `:scope > .label-container${NODE_SHAPES}, :scope > .label-container > ${NODE_SHAPES}`,
      ) ?? group.querySelector(`:scope > ${NODE_SHAPES}`)
    );
  }
  return group.querySelector(':scope > rect');
}

function restoreLabelContrast(svg: SVGSVGElement, view: Window) {
  for (const label of svg.querySelectorAll<SVGTextElement>(
    '.cluster-label text, text.task, text.journey-section, .node > .label text, .timeline-node text, .branchLabel text, .edgeLabel text',
  )) {
    if (!label.textContent?.trim()) continue;

    const edge = label.closest('.edgeLabel');
    const backdrop = edge
      ? label.parentElement?.querySelector<SVGRectElement>(':scope > rect.background')
      : findLabelBackdrop(label);
    if (!backdrop) continue;

    const fill = readFill(backdrop, view);
    if (!fill?.alpha) continue;
    const style = view.getComputedStyle(backdrop);
    const opacity = Number(style.opacity || 1);
    const fillOpacity = Number(style.fillOpacity || 1);
    if (opacity <= 0 || fillOpacity <= 0) continue;
    if (edge) {
      // An edge backing can overlap the page, a link, or a differently colored subgraph.
      if (opacity < 1) backdrop.style.opacity = '1';
      if (fillOpacity < 1) backdrop.style.fillOpacity = '1';
      if (fill.alpha < 1) backdrop.style.fill = fill.hex;
    } else if (opacity * fillOpacity * fill.alpha < 1) {
      continue;
    }

    let replacement: string | undefined;
    for (const run of [label, ...label.querySelectorAll<SVGTSpanElement>('tspan')]) {
      const ink = readFill(run, view);
      if (ink?.alpha && getRawContrastRatio(ink.hex, fill.hex) < MIN_LABEL_CONTRAST) {
        replacement ??= contrastingInk(fill.hex);
        run.style.fill = replacement;
      }
    }
  }
}

function restoreSankeyLabels(svg: SVGSVGElement, view: Window) {
  if (svg.getAttribute('aria-roledescription') !== 'sankey') return;
  const labels = svg.querySelector(':scope > g.node-labels');
  const links = svg.querySelector(':scope > g.links');
  if (!labels || !links) return;

  // Mermaid paints the ribbons over the text, and one label may cross several ribbon colors.
  links.after(labels);
  for (const label of labels.querySelectorAll<SVGTextElement>(
    'text:not(.sankey-label-bg, .sankey-label-fg)',
  )) {
    const ink = readFill(label, view);
    const stroke = view.getComputedStyle(label).stroke;
    if (!ink?.alpha || (stroke && stroke !== 'none' && parsePaint(stroke)?.alpha !== 0)) continue;
    label.style.stroke = contrastingInk(ink.hex);
    label.style.strokeWidth = '2px';
    label.style.strokeLinejoin = 'round';
    label.style.paintOrder = 'stroke';
  }
}

export function sanitizeMermaidPresentation(
  container: HTMLElement,
  markup: string,
  sanitize: (svg: string) => string,
): boolean {
  const document = container.ownerDocument;
  const view = document.defaultView;
  const template = document.createElement('template');
  template.innerHTML = markup;
  const original = template.content.querySelector('svg');

  if (!original) {
    container.innerHTML = sanitize(markup);
    return false;
  }

  const originalInlineStyles = [original, ...original.querySelectorAll<SVGElement>('[style]')];
  originalInlineStyles.forEach((node, index) => node.setAttribute(INLINE_STYLE_KEY, String(index)));
  container.innerHTML = sanitize(original.outerHTML);
  const svg = container.querySelector('svg');
  if (!svg) return false;

  setIntrinsicSize(svg);
  const taggedNodes = [svg, ...svg.querySelectorAll<SVGElement>(`[${INLINE_STYLE_KEY}]`)];
  const localIds = new Set([
    svg.id,
    ...Array.from(svg.querySelectorAll('[id]'), (node) => node.id),
  ]);
  const propertiesByNode = new Map<SVGElement, Set<string>>();
  const track = (node: SVGElement, values: StyleValues) => {
    if (!values.length) return;
    const properties = propertiesByNode.get(node) ?? new Set<string>();
    values.forEach(([name]) => properties.add(name));
    propertiesByNode.set(node, properties);
  };

  for (const node of taggedNodes) {
    const originalNode = originalInlineStyles[Number(node.getAttribute(INLINE_STYLE_KEY))];
    node.removeAttribute(INLINE_STYLE_KEY);
    if (!originalNode?.style) continue;
    const values = readPresentationStyles(originalNode.style, localIds);
    for (const [name, value, priority] of values) node.style.setProperty(name, value, priority);
    track(node, values);
  }

  if (!view || typeof view.CSSStyleSheet?.prototype.replaceSync !== 'function') return false;
  const css = Array.from(original.querySelectorAll('style'), (style) => style.textContent).join(
    '\n',
  );
  const rules = new view.CSSStyleSheet();
  rules.replaceSync(css);
  const stylesheet: string[] = [];
  for (const rule of Array.from(rules.cssRules)) {
    if (!(rule instanceof view.CSSStyleRule)) continue;
    const values = readPresentationStyles(rule.style, localIds);
    if (!values.length || rule.selectorText.includes('<')) continue;

    const selector = `:is(${rule.selectorText})`;
    const matched = Array.from(svg.querySelectorAll<SVGElement>(selector));
    if (svg.matches(selector)) matched.push(svg);
    if (!matched.length) continue;

    matched.forEach((node) => track(node, values));
    const declarations = values.map(
      ([name, value, priority]) => `${name}:${value}${priority ? ' !important' : ''}`,
    );
    stylesheet.push(
      `${selector}:where(${STAGE_SELECTOR}, ${STAGE_SELECTOR} *){${declarations.join(';')}}`,
    );
  }

  if (!stylesheet.length || !document.body) return false;
  const stage = document.createElement('div');
  stage.dataset.vbMermaidStyleStage = '';
  stage.setAttribute('aria-hidden', 'true');
  stage.style.cssText = 'position:fixed;left:-10000px;top:0;opacity:0;pointer-events:none';
  const style = document.createElement('style');
  style.textContent = stylesheet.join('\n');
  stage.append(style, svg);
  document.body.append(stage);

  // Resolve only SVG presentation rules so downloaded diagrams keep the renderer's layout and colors.
  try {
    const resolved = Array.from(propertiesByNode, ([node, properties]) => {
      const computed = view.getComputedStyle(node);
      const values = readPresentationStyles(computed, localIds, properties);
      return { node, values };
    });
    for (const { node, values } of resolved) {
      for (const [name, value] of values) node.style.setProperty(name, value);
    }
    style.remove();
    restoreLabelContrast(svg, view);
    restoreSankeyLabels(svg, view);
  } finally {
    container.append(svg);
    stage.remove();
  }

  svg.dataset.vbMermaidStyled = '';
  return true;
}
