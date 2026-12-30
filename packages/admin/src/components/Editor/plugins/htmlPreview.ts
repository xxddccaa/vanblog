import { getProcessor, type BytemdPlugin } from 'bytemd';
import { message } from 'antd';
import copy from 'copy-to-clipboard';
import {
  createHtmlPreviewPlugin,
  type SandboxDarkAdaptMode,
  type SandboxThemeMode,
} from '@vanblog/markdown-plugins/html-preview';

export type AdminSandboxThemeMode = SandboxThemeMode;
export type AdminSandboxDarkAdaptMode = SandboxDarkAdaptMode;

const parseMarkdown = (markdown: string) => getProcessor({}).parse(markdown);

export interface AdminHtmlPreviewPluginOptions {
  debounceMs?: number;
  lazy?: boolean;
  persistentOverlay?: boolean;
  withActions?: boolean;
}

export function htmlPreviewPlugin(
  themeMode: AdminSandboxThemeMode,
  options?: AdminHtmlPreviewPluginOptions,
): BytemdPlugin {
  return createHtmlPreviewPlugin({
    themeMode,
    persistentOverlay: options?.persistentOverlay ?? false,
    lazy: options?.lazy ?? false,
    debounceMs: options?.debounceMs ?? 350,
    withActions: options?.withActions ?? false,
    enableSourceAndCopy: true,
    prefScopeSelector: '.document-viewer, .editor-wrapper',
    preserveSourceLineAttributes: true,
    parseMarkdown,
    copyText: (source) => {
      copy(source);
    },
    onCopySuccess: () => {
      message.success('源码已复制');
    },
  }) as BytemdPlugin;
}
