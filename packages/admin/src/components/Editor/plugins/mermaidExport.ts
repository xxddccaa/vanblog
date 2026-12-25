import type { BytemdPlugin } from 'bytemd';
import { message } from 'antd';
import {
  createMermaidExportViewerEffect,
  downloadMermaidPng,
  downloadMermaidSvg,
  enhanceMermaidExportControls as enhanceSharedMermaidExportControls,
  type MermaidExportFormat,
} from '@vanblog/style-engine/mermaid-export';
import type { MermaidThemeMode } from '../mermaidTheme';

const notifyExportError = (_format: MermaidExportFormat, _error: unknown, userMessage: string) => {
  message.error(userMessage);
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
