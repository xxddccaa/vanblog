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

const DARK_THEME_VARIABLE_OVERRIDES = {
  background: 'transparent',
  // The dark theme uses textColor, while a local base theme derives nodeTextColor from primaryTextColor.
  textColor: '#f1f5f9',
  titleColor: '#f1f5f9',
  clusterBkg: '#1e293b',
  clusterBorder: '#60a5fa',
  edgeLabelBackground: '#0f172a',
  labelTextColor: '#f1f5f9',
  lineColor: '#cbd5e1',
  defaultLinkColor: '#cbd5e1',
  actorTextColor: '#f1f5f9',
  actorBorder: '#60a5fa',
  actorBkg: '#1e293b',
  signalColor: '#cbd5e1',
  signalTextColor: '#f1f5f9',
  noteBkgColor: '#1e293b',
  noteTextColor: '#f1f5f9',
  noteBorderColor: '#60a5fa',
  labelBoxBkgColor: '#1e293b',
  labelBoxBorderColor: '#60a5fa',
  loopTextColor: '#f1f5f9',
  activationBkgColor: '#334155',
  activationBorderColor: '#60a5fa',
  classText: '#f1f5f9',
  relationColor: '#cbd5e1',
  relationLabelColor: '#f1f5f9',
  transitionColor: '#cbd5e1',
  transitionLabelColor: '#f1f5f9',
  stateBkg: '#1e293b',
  stateBorder: '#60a5fa',
  compositeBackground: '#0f172a',
  compositeBorder: '#60a5fa',
  altBackground: '#1e293b',
} as const;

export function getMermaidConfig(themeMode: MermaidThemeMode = 'light') {
  const sharedConfig = getSharedMermaidConfig(themeMode);
  if (normalizeMermaidThemeMode(themeMode) !== 'dark') {
    return sharedConfig;
  }

  const themeVariables =
    (sharedConfig as { themeVariables?: Record<string, unknown> }).themeVariables ?? {};
  return {
    ...sharedConfig,
    themeVariables: {
      ...themeVariables,
      ...DARK_THEME_VARIABLE_OVERRIDES,
    },
  };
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
