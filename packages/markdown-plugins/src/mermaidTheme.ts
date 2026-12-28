import type { MarkdownBytemdPlugin } from './types.js';
import { sanitizeDiagramSvg } from './sanitize.js';
import { normalizeMermaidThemeMode, type MermaidThemeMode } from './themeMode.js';

export { normalizeMermaidThemeMode, type MermaidThemeMode };

export const MERMAID_CODE_SELECTOR = 'pre > code.language-mermaid';
export const WEBSITE_MERMAID_FONT_FAMILY = 'Trebuchet MS, Verdana, Arial, sans-serif';
export const ADMIN_MERMAID_FONT_FAMILY = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

export const MERMAID_DARK_THEME_VARIABLES = {
  primaryColor: '#1e3a5f',
  primaryTextColor: '#e2e8f0',
  primaryBorderColor: '#4a9eff',
  lineColor: '#94a3b8',
  secondaryColor: '#1e293b',
  tertiaryColor: '#334155',
  noteBkgColor: '#1e293b',
  noteTextColor: '#e2e8f0',
  actorTextColor: '#e2e8f0',
  actorBorder: '#4a9eff',
  actorBkg: '#1e293b',
  signalColor: '#e2e8f0',
  labelBoxBkgColor: '#1e293b',
  labelTextColor: '#e2e8f0',
} as const;

export const MERMAID_LIGHT_THEME_VARIABLES = {
  primaryColor: '#dbeafe',
  primaryTextColor: '#1e293b',
  primaryBorderColor: '#3b82f6',
  lineColor: '#64748b',
  secondaryColor: '#f1f5f9',
  tertiaryColor: '#e2e8f0',
  noteBkgColor: '#fef3c7',
  noteTextColor: '#1e293b',
  noteBorderColor: '#f59e0b',
} as const;

export type MermaidRenderer = {
  initialize: (config: Record<string, unknown>) => void;
  render: (
    id: string,
    text: string,
  ) => Promise<{
    svg: string;
  }>;
};

export interface MermaidConfigOptions {
  startOnLoad?: boolean;
  fontFamily?: string;
  strictSecurity?: boolean;
  includeDarkModeFlag?: boolean;
}

export interface RenderMermaidBlocksOptions {
  loadMermaid: () => Promise<MermaidRenderer>;
  getConfig?: (themeMode: MermaidThemeMode) => Record<string, unknown>;
  idPrefix?: string;
  sanitizeSvg?: (svg: string) => string;
  logLabel?: string;
  isActive?: () => boolean;
}

export interface CreateMermaidPluginOptions extends RenderMermaidBlocksOptions {
  observeMutations?: boolean;
  withActions?: boolean;
}

const observerRegistry = new WeakMap<HTMLElement, MutationObserver>();
const pendingRenders = new WeakMap<
  HTMLElement,
  {
    theme: MermaidThemeMode;
    isActive: () => boolean;
    promise: Promise<void>;
  }
>();

let mermaidId = 0;
let renderQueue: Promise<void> = Promise.resolve();

// Mermaid configuration is global, so callers share one FIFO queue to avoid theme races.
export function enqueueMermaidRender<T>(task: () => Promise<T>): Promise<T> {
  const result = renderQueue.then(task);
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// Follow Mermaid's official light/dark themes instead of forcing one custom base palette across both site themes.
export function getMermaidConfig(
  themeMode: MermaidThemeMode = 'light',
  options?: MermaidConfigOptions,
) {
  const resolvedThemeMode = normalizeMermaidThemeMode(themeMode);
  const startOnLoad = options?.startOnLoad ?? true;
  const fontFamily = options?.fontFamily ?? WEBSITE_MERMAID_FONT_FAMILY;
  const includeDarkModeFlag = options?.includeDarkModeFlag !== false;
  // Always lock strict mode and disable HTML labels so Mermaid emits native SVG text instead of <foreignObject>, which sanitizeDiagramSvg strips.
  const securityConfig = {
    securityLevel: 'strict' as const,
    htmlLabels: false,
    flowchart: {
      htmlLabels: false,
    },
  };

  if (resolvedThemeMode === 'dark') {
    return {
      startOnLoad,
      ...securityConfig,
      ...(includeDarkModeFlag ? { darkMode: true } : {}),
      theme: 'dark' as const,
      themeVariables: { ...MERMAID_DARK_THEME_VARIABLES },
      fontFamily,
    };
  }

  return {
    startOnLoad,
    ...securityConfig,
    ...(includeDarkModeFlag ? { darkMode: false } : {}),
    theme: 'default' as const,
    themeVariables: { ...MERMAID_LIGHT_THEME_VARIABLES },
    fontFamily,
  };
}

export async function renderMermaidBlocks(
  markdownBody: HTMLElement,
  themeMode: MermaidThemeMode,
  options: RenderMermaidBlocksOptions,
): Promise<void> {
  const isActive = options.isActive ?? (() => true);
  const idPrefix = options.idPrefix ?? 'vb-mermaid';
  const logLabel = options.logLabel ?? 'Mermaid render failed';
  const sanitizeSvg = options.sanitizeSvg ?? sanitizeDiagramSvg;
  const getConfig =
    options.getConfig ?? ((mode: MermaidThemeMode) => ({ ...getMermaidConfig(mode), startOnLoad: false }));

  const blocks = markdownBody.querySelectorAll<HTMLElement>(
    `${MERMAID_CODE_SELECTOR}, .bytemd-mermaid[data-vb-mermaid-source]`,
  );

  await Promise.all(
    Array.from(blocks, (block) => {
      const raw = block.matches(MERMAID_CODE_SELECTOR);
      const target = raw ? block.parentElement : block;
      const source = raw ? block.textContent?.trim() : block.dataset.vbMermaidSource;
      if (!target || !source || !isActive()) return;

      const pending = pendingRenders.get(target);
      if (pending?.theme === themeMode && pending.isActive()) return pending.promise;
      // Invalidate an older request even if the existing SVG already has the desired theme.
      pendingRenders.delete(target);
      if (target.dataset.vbMermaidRendered === themeMode) return;

      const request = { theme: themeMode, isActive, promise: Promise.resolve() };
      const canCommit = () =>
        isActive() && markdownBody.contains(target) && pendingRenders.get(target) === request;
      pendingRenders.set(target, request);

      // Mermaid configuration is global, so configure and render each SVG as one queued job.
      request.promise = enqueueMermaidRender(async () => {
        if (!canCommit()) return;
        try {
          const mermaid = await options.loadMermaid();
          if (!canCommit()) return;
          mermaid.initialize(getConfig(themeMode));
          const { svg } = await mermaid.render(`${idPrefix}-${Date.now()}-${mermaidId++}`, source);
          if (!canCommit()) return;
          const container = document.createElement('div');
          container.className = 'bytemd-mermaid';
          container.dataset.vbMermaidSource = source;
          container.dataset.vbMermaidRendered = themeMode;
          container.style.lineHeight = 'initial';
          container.innerHTML = sanitizeSvg(svg);
          target.replaceWith(container);
        } catch (error) {
          if (canCommit()) console.error(logLabel, error);
        } finally {
          if (pendingRenders.get(target) === request) pendingRenders.delete(target);
        }
      });
      return request.promise;
    }),
  );
}

export function createMermaidEditorActions(): NonNullable<MarkdownBytemdPlugin['actions']> {
  return [
    {
      title: 'Mermaid',
      icon: '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 48 48"><path stroke="currentColor" stroke-linejoin="round" stroke-width="4" d="M17 6h14v9H17zM6 33h14v9H6zM28 33h14v9H28z"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="4" d="M24 16v8M13 33v-9h22v9"/></svg>',
      cheatsheet: '```mermaid',
      handler: {
        type: 'dropdown',
        actions: [
          {
            title: '流程图',
            handler: {
              type: 'action',
              click({ editor, appendBlock, codemirror }: any) {
                const code = 'graph TD\n    Start --> Stop';
                const { line } = appendBlock('```mermaid\n' + code + '\n```');
                editor.setSelection(
                  codemirror.Pos(line + 1, 0),
                  codemirror.Pos(line + 1 + code.split('\n').length),
                );
                editor.focus();
              },
            },
          },
          {
            title: '时序图',
            handler: {
              type: 'action',
              click({ editor, appendBlock, codemirror }: any) {
                const code = 'sequenceDiagram\n    Alice->>Bob: Hello\n    Bob-->>Alice: Hi';
                const { line } = appendBlock('```mermaid\n' + code + '\n```');
                editor.setSelection(
                  codemirror.Pos(line + 1, 0),
                  codemirror.Pos(line + 1 + code.split('\n').length),
                );
                editor.focus();
              },
            },
          },
          {
            title: '饼图',
            handler: {
              type: 'action',
              click({ editor, appendBlock, codemirror }: any) {
                const code = 'pie title 示例\n    "A" : 40\n    "B" : 35\n    "C" : 25';
                const { line } = appendBlock('```mermaid\n' + code + '\n```');
                editor.setSelection(
                  codemirror.Pos(line + 1, 0),
                  codemirror.Pos(line + 1 + code.split('\n').length),
                );
                editor.focus();
              },
            },
          },
        ],
      },
    },
  ];
}

export function createMermaidPlugin(
  themeMode: MermaidThemeMode = 'light',
  options: CreateMermaidPluginOptions,
): MarkdownBytemdPlugin {
  return {
    viewerEffect({ markdownBody }) {
      let active = true;
      const scopedOptions: RenderMermaidBlocksOptions = {
        ...options,
        isActive: () => active && (options.isActive ? options.isActive() : true),
      };

      if (options.observeMutations) {
        const existingObserver = observerRegistry.get(markdownBody);
        existingObserver?.disconnect();

        void renderMermaidBlocks(markdownBody, themeMode, scopedOptions);

        const observer = new MutationObserver(() => {
          void renderMermaidBlocks(markdownBody, themeMode, scopedOptions);
        });

        observer.observe(markdownBody, {
          childList: true,
          subtree: true,
        });

        observerRegistry.set(markdownBody, observer);
        return () => {
          active = false;
          observer.disconnect();
          if (observerRegistry.get(markdownBody) === observer) {
            observerRegistry.delete(markdownBody);
          }
        };
      }

      void renderMermaidBlocks(markdownBody, themeMode, scopedOptions);
      return () => {
        active = false;
      };
    },
    ...(options.withActions ? { actions: createMermaidEditorActions() } : {}),
  };
}
