import type { MarkdownBytemdPlugin } from './types.js';
import { sanitizeDiagramSvg } from './sanitize.js';
import { appendEditorBlock } from './editorActions.js';

export type DiagramThemeMode = 'light' | 'dark';

export interface DiagramRenderOptions {
  themeMode: DiagramThemeMode;
}

export interface DiagramRenderer {
  languages: string[];
  render(source: string, opts: DiagramRenderOptions): Promise<string>;
}

export const WAVEDROM_LANGUAGES = ['wavedrom'];

export const ALL_DIAGRAM_LANGUAGES = [...WAVEDROM_LANGUAGES];

const diagramCache = new Map<string, { data: string; timestamp: number }>();
const CACHE_TTL_MS = 30 * 60 * 1000;

function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return Math.abs(hash).toString(36);
}

export function getCacheKey(type: string, source: string, themeMode: string): string {
  return `${type}_${themeMode}_${simpleHash(source)}`;
}

export function getCachedDiagram(type: string, source: string, themeMode: string): string | null {
  const key = getCacheKey(type, source, themeMode);
  const cached = diagramCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }
  if (cached) {
    diagramCache.delete(key);
  }
  return null;
}

export function setCachedDiagram(
  type: string,
  source: string,
  themeMode: string,
  svg: string,
): void {
  const key = getCacheKey(type, source, themeMode);
  diagramCache.set(key, { data: svg, timestamp: Date.now() });
  if (diagramCache.size > 200) {
    const entries = Array.from(diagramCache.entries());
    entries
      .sort((a, b) => a[1].timestamp - b[1].timestamp)
      .slice(0, 50)
      .forEach(([k]) => diagramCache.delete(k));
  }
}

export function clearDiagramCache(): void {
  diagramCache.clear();
}

const PRESENTATION_ATTRIBUTES = new Set([
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'font-variant',
  'font-stretch',
  'text-anchor',
  'opacity',
  'color',
]);

export function inlineWaveDromSkinPresentation(
  markup: string,
  skinCss: string,
  dark: boolean,
): string {
  const svg = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const apply = (element: Element, declarations: CSSStyleDeclaration) => {
    for (let i = 0; i < declarations.length; i += 1) {
      const property = declarations[i];
      const value = declarations.getPropertyValue(property);
      if (PRESENTATION_ATTRIBUTES.has(property)) {
        element.setAttribute(property, value);
      } else if (property === 'marker-start' || property === 'marker-end') {
        // Arrow references must resolve to a marker in this SVG, never an external URL.
        const reference = /^url\(\s*(['"]?)#([\w:.-]+)\1\s*\)$/i.exec(value.trim());
        if (reference && svg.getElementById(reference[2])?.localName === 'marker') {
          element.setAttribute(property, `url(#${reference[2]})`);
        }
      }
    }
  };
  // Keep the library skin as SVG attributes so sanitization can still forbid CSS.
  if (skinCss) {
    const style = document.createElement('style');
    style.media = 'not all';
    style.textContent = skinCss;
    document.head.append(style);
    try {
      Array.from(style.sheet?.cssRules || []).forEach((rule) => {
        if (rule.type !== CSSRule.STYLE_RULE) return;
        const styleRule = rule as CSSStyleRule;
        svg
          .querySelectorAll(styleRule.selectorText)
          .forEach((element) => apply(element, styleRule.style));
      });
    } finally {
      style.remove();
    }
  }
  svg.querySelectorAll('style').forEach((node) => node.remove());
  svg.querySelectorAll<SVGElement>('[style]').forEach((element) => {
    apply(element, element.style);
    element.removeAttribute('style');
  });
  // Expand only local library glyphs; the sanitizer intentionally removes SVG use elements.
  svg.querySelectorAll('use').forEach((use) => {
    const href = use.getAttribute('href') || use.getAttribute('xlink:href');
    const glyph = href?.startsWith('#') ? svg.getElementById(href.slice(1)) : null;
    if (!glyph || glyph.contains(use)) return;
    const group = svg.createElementNS('http://www.w3.org/2000/svg', 'g');
    for (const attribute of Array.from(use.attributes)) {
      if (!['href', 'xlink:href', 'x', 'y'].includes(attribute.name)) {
        group.setAttribute(attribute.name, attribute.value);
      }
    }
    if (use.hasAttribute('x') || use.hasAttribute('y')) {
      group.setAttribute(
        'transform',
        `${use.getAttribute('transform') || ''} translate(${use.getAttribute('x') || 0} ${
          use.getAttribute('y') || 0
        })`,
      );
    }
    const clone = glyph.cloneNode(true) as Element;
    clone.removeAttribute('id');
    group.append(clone);
    use.replaceWith(group);
  });
  const background = svg.querySelector('[id^="waves_"] > rect');
  background?.setAttribute('fill', dark ? '#1f2020' : '#ffffff');
  return new XMLSerializer().serializeToString(svg.documentElement);
}

export interface WaveDromLoaders {
  loadWaveDrom: () => Promise<any>;
  loadDarkSkin: () => Promise<any>;
}

export async function renderWaveDromDiagram(
  source: string,
  opts: DiagramRenderOptions,
  loaders: WaveDromLoaders,
): Promise<string> {
  const cached = getCachedDiagram('wavedrom', source, opts.themeMode);
  if (cached) return cached;

  const wd = await loaders.loadWaveDrom();
  let parsed: any;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('Invalid WaveDrom JSON');
  }

  const darkSkinModule = opts.themeMode === 'dark' ? await loaders.loadDarkSkin() : null;
  const skin = darkSkinModule ? darkSkinModule.default ?? darkSkinModule : wd.waveSkin;
  const skinTemplate = skin.default || skin[Object.keys(skin)[0]];
  const skinCss =
    skinTemplate.find((node: unknown) => Array.isArray(node) && node[0] === 'style')?.[2] || '';
  const svg = inlineWaveDromSkinPresentation(
    wd.onml.stringify(wd.renderAny(0, parsed, skin)),
    skinCss,
    opts.themeMode === 'dark',
  );
  setCachedDiagram('wavedrom', source, opts.themeMode, svg);
  return svg;
}

export function extractDiagramLanguage(codeEl: Element): string | null {
  const classes = codeEl.className.split(/\s+/);
  for (const cls of classes) {
    const match = cls.match(/^language-(.+)$/);
    if (match && ALL_DIAGRAM_LANGUAGES.includes(match[1])) {
      return match[1];
    }
  }
  return null;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadSvg(container: HTMLElement, themeMode: DiagramThemeMode): void {
  const svgEl = container.querySelector('svg');
  if (!svgEl) return;

  const clone = svgEl.cloneNode(true) as SVGElement;
  const bg = themeMode === 'dark' ? '#0f172a' : '#ffffff';
  clone.setAttribute('style', `background-color: ${bg}`);

  const serializer = new XMLSerializer();
  const svgStr = '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(clone);

  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, 'diagram.svg');
}

function downloadPng(container: HTMLElement, themeMode: DiagramThemeMode): void {
  const svgEl = container.querySelector('svg');
  if (!svgEl) return;

  const clone = svgEl.cloneNode(true) as SVGElement;
  const bg = themeMode === 'dark' ? '#0f172a' : '#ffffff';
  clone.setAttribute('style', `background-color: ${bg}`);

  const bbox = svgEl.getBoundingClientRect();
  const width = bbox.width * 2;
  const height = bbox.height * 2;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(clone);
  const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const img = new Image();
  img.onload = () => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    canvas.toBlob((blob) => {
      if (blob) triggerDownload(blob, 'diagram.png');
    }, 'image/png');
  };
  img.src = dataUrl;
}

function addExportToolbar(container: HTMLElement, themeMode: DiagramThemeMode): void {
  const toolbar = document.createElement('div');
  toolbar.className = 'vb-diagram-toolbar';

  const svgBtn = document.createElement('button');
  svgBtn.type = 'button';
  svgBtn.className = 'vb-diagram-action-btn';
  svgBtn.textContent = 'SVG';
  svgBtn.title = '下载 SVG';
  svgBtn.addEventListener('click', () => downloadSvg(container, themeMode));

  const pngBtn = document.createElement('button');
  pngBtn.type = 'button';
  pngBtn.className = 'vb-diagram-action-btn';
  pngBtn.textContent = 'PNG';
  pngBtn.title = '下载 PNG';
  pngBtn.addEventListener('click', () => downloadPng(container, themeMode));

  toolbar.appendChild(svgBtn);
  toolbar.appendChild(pngBtn);
  container.appendChild(toolbar);
}

const diagramErrors = new WeakMap<HTMLElement, HTMLElement>();
const pendingRenders = new WeakMap<
  HTMLElement,
  {
    theme: DiagramThemeMode;
    isActive: () => boolean;
    promise: Promise<void>;
  }
>();

export interface RenderDiagramBlocksOptions {
  renderWaveDrom: (source: string, opts: DiagramRenderOptions) => Promise<string>;
  isActive?: () => boolean;
  enableExportToolbar?: boolean;
  errorPrefix?: string;
}

export async function renderDiagramBlocks(
  container: HTMLElement,
  themeMode: DiagramThemeMode,
  options: RenderDiagramBlocksOptions,
): Promise<void> {
  const isActive = options.isActive ?? (() => true);
  const selector = ALL_DIAGRAM_LANGUAGES.map((lang) => `pre > code.language-${lang}`).join(', ');

  const codeElements = container.querySelectorAll<HTMLElement>(
    `${selector}, .vb-diagram-container[data-diagram-source]`,
  );
  if (!codeElements.length) return;

  const renderPromises: Promise<void>[] = [];

  codeElements.forEach((codeEl) => {
    const raw = codeEl.matches(selector);
    const target = raw ? codeEl.parentElement : codeEl;
    const language = raw ? extractDiagramLanguage(codeEl) : codeEl.dataset.diagramType;
    const source = (raw ? codeEl.textContent : codeEl.dataset.diagramSource) || '';
    if (!target || !language || !source.trim() || !isActive()) return;

    const pending = pendingRenders.get(target);
    if (pending?.theme === themeMode && pending.isActive()) {
      renderPromises.push(pending.promise);
      return;
    }
    pendingRenders.delete(target);
    diagramErrors.get(target)?.remove();
    diagramErrors.delete(target);
    if (target.dataset.vbDiagramRendered === themeMode) return;

    const request = { theme: themeMode, isActive, promise: Promise.resolve() };
    const canCommit = () =>
      isActive() && container.contains(target) && pendingRenders.get(target) === request;
    pendingRenders.set(target, request);
    request.promise = renderSingleDiagram(target, language, source, themeMode, canCommit, options).finally(
      () => {
        if (pendingRenders.get(target) === request) pendingRenders.delete(target);
      },
    );
    renderPromises.push(request.promise);
  });

  await Promise.allSettled(renderPromises);
}

async function renderSingleDiagram(
  preEl: HTMLElement,
  language: string,
  source: string,
  themeMode: DiagramThemeMode,
  canCommit: () => boolean,
  options: RenderDiagramBlocksOptions,
): Promise<void> {
  try {
    let svg: string;

    if (WAVEDROM_LANGUAGES.includes(language)) {
      svg = await options.renderWaveDrom(source, { themeMode });
    } else {
      return;
    }

    if (!canCommit()) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'vb-diagram-container';
    wrapper.setAttribute('data-diagram-type', language);
    wrapper.setAttribute('data-diagram-source', source);
    wrapper.setAttribute('data-vb-diagram-rendered', themeMode);
    wrapper.innerHTML = sanitizeDiagramSvg(svg);

    if (options.enableExportToolbar) {
      addExportToolbar(wrapper, themeMode);
    }

    preEl.replaceWith(wrapper);
  } catch (error) {
    if (!canCommit()) return;
    const errDiv = document.createElement('div');
    errDiv.className = 'vb-diagram-error';
    const prefix = options.errorPrefix ?? 'Diagram render error';
    errDiv.textContent = `${prefix}: ${(error as Error).message}`;
    preEl.after(errDiv);
    diagramErrors.set(preEl, errDiv);
  }
}

export interface CreateDiagramPluginOptions {
  withActions?: boolean;
}

const WAVEDROM_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 16h3V8h4v8h4V8h4v8h3"/></svg>';

const WAVEDROM_TEMPLATE = [
  '```wavedrom',
  '{',
  '  "signal": [',
  '    { "name": "clk", "wave": "p......" },',
  '    { "name": "data", "wave": "x.345x.", "data": ["A", "B", "C"] }',
  '  ]',
  '}',
  '```',
].join('\n');

export function createDiagramEditorActions(): NonNullable<MarkdownBytemdPlugin['actions']> {
  return [
    {
      title: 'WaveDrom 时序图',
      icon: WAVEDROM_ICON,
      cheatsheet: '```wavedrom',
      handler: {
        type: 'action',
        click: (ctx: any) => {
          const { editor, codemirror } = ctx;
          const line = appendEditorBlock(ctx, WAVEDROM_TEMPLATE);
          editor.setSelection(codemirror.Pos(line + 1, 0), codemirror.Pos(line + 1, 0));
          editor.focus();
        },
      },
    },
  ];
}

export function createDiagramPlugin(
  themeMode: DiagramThemeMode,
  onRender: (markdownBody: HTMLElement, themeMode: DiagramThemeMode) => void,
  options?: CreateDiagramPluginOptions,
): MarkdownBytemdPlugin {
  return {
    viewerEffect: ({ markdownBody }) => {
      onRender(markdownBody, themeMode);
    },
    ...(options?.withActions ? { actions: createDiagramEditorActions() } : {}),
  };
}
