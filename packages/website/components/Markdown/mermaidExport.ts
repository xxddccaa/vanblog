import type { BytemdPlugin } from 'bytemd';
import toast from 'react-hot-toast';
import {
  createMermaidExportViewerEffect,
  downloadMermaidPng,
  downloadMermaidSvg,
  enhanceMermaidExportControls as enhanceSharedMermaidExportControls,
  type MermaidExportFormat,
} from '@vanblog/style-engine/mermaid-export';
import type { MermaidThemeMode } from './mermaidTheme';

const notifyExportError = (_format: MermaidExportFormat, _error: unknown, userMessage: string) => {
  toast.error(userMessage);
};

export { downloadMermaidPng, downloadMermaidSvg };

export function enhanceMermaidExportControls(
  markdownBody: HTMLElement,
  themeMode: MermaidThemeMode,
) {
  enhanceSharedMermaidExportControls(markdownBody, themeMode, {
    onError: notifyExportError,
  });
}

export function customMermaidExportPlugin(themeMode: MermaidThemeMode): BytemdPlugin {
  return {
    viewerEffect: createMermaidExportViewerEffect(themeMode, {
      onError: notifyExportError,
    }),
  };
}
