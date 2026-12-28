import type { BytemdPlugin } from 'bytemd';
import {
  ADMIN_MERMAID_FONT_FAMILY,
  createMermaidPlugin,
  enqueueMermaidRender,
  getMermaidConfig as getSharedMermaidConfig,
  normalizeMermaidThemeMode,
  type MermaidRenderer,
  type MermaidThemeMode,
} from '@vanblog/markdown-plugins/mermaid-theme';
import { sanitizeDiagramSvg } from './sanitize';

export { enqueueMermaidRender, normalizeMermaidThemeMode, type MermaidThemeMode };

let mermaidModule: MermaidRenderer | null = null;

async function loadMermaid(): Promise<MermaidRenderer> {
  if (!mermaidModule) {
    mermaidModule = (await import('mermaid')).default as MermaidRenderer;
  }
  return mermaidModule;
}

export function getMermaidConfig(themeMode: MermaidThemeMode = 'light') {
  return getSharedMermaidConfig(themeMode, {
    startOnLoad: false,
    fontFamily: ADMIN_MERMAID_FONT_FAMILY,
    strictSecurity: true,
    includeDarkModeFlag: false,
  });
}

export const customMermaidPlugin = (themeMode: MermaidThemeMode = 'light'): BytemdPlugin =>
  createMermaidPlugin(themeMode, {
    loadMermaid,
    getConfig: getMermaidConfig,
    idPrefix: 'vb-admin-mermaid',
    sanitizeSvg: sanitizeDiagramSvg,
    logLabel: 'Admin mermaid render failed',
    observeMutations: false,
    withActions: true,
  }) as BytemdPlugin;
