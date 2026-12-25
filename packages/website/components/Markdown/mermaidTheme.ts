import type { BytemdPlugin } from 'bytemd';
import {
  createMermaidPlugin,
  getMermaidConfig as getSharedMermaidConfig,
  renderMermaidBlocks as renderSharedMermaidBlocks,
  type MermaidRenderer,
  type MermaidThemeMode,
} from '@vanblog/markdown-plugins/mermaid-theme';
import { sanitizeDiagramSvg } from './sanitize';
import { normalizeMermaidThemeMode } from './themeMode';

export { normalizeMermaidThemeMode, type MermaidThemeMode };

let mermaidLoader: Promise<MermaidRenderer> | null = null;

function loadMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((module) => module.default as MermaidRenderer);
  }
  return mermaidLoader;
}

export function getMermaidConfig(themeMode: MermaidThemeMode = 'light') {
  return getSharedMermaidConfig(themeMode);
}

export function renderMermaidBlocks(
  markdownBody: HTMLElement,
  themeMode: MermaidThemeMode,
  isActive: () => boolean = () => true,
) {
  return renderSharedMermaidBlocks(markdownBody, themeMode, {
    loadMermaid,
    getConfig: (mode) => ({ ...getMermaidConfig(mode), startOnLoad: false }),
    idPrefix: 'vb-mermaid',
    sanitizeSvg: sanitizeDiagramSvg,
    logLabel: 'Website Mermaid render failed',
    isActive,
  });
}

export const customMermaidPlugin = (themeMode: MermaidThemeMode = 'light'): BytemdPlugin =>
  createMermaidPlugin(themeMode, {
    loadMermaid,
    getConfig: (mode) => ({ ...getMermaidConfig(mode), startOnLoad: false }),
    idPrefix: 'vb-mermaid',
    sanitizeSvg: sanitizeDiagramSvg,
    logLabel: 'Website Mermaid render failed',
    observeMutations: true,
  }) as BytemdPlugin;
