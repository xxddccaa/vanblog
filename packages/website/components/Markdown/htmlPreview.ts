import { getProcessor, type BytemdPlugin } from 'bytemd';
import {
  createHtmlPreviewPlugin,
  enhanceHtmlPreviewBlocks as enhanceSharedHtmlPreviewBlocks,
  syncHtmlPreviewTheme,
  type SandboxThemeMode,
} from '@vanblog/markdown-plugins/html-preview';
import { acquireBodyScrollLock } from '../../utils/bodyScrollLock';
import {
  observeHostSandboxThemeTokens,
  readHostSandboxThemeTokens,
} from '../../utils/sandboxThemeTokens';
import type { SandboxThemeTokens } from '../../utils/htmlSandbox';

const parseMarkdown = (markdown: string) => getProcessor({}).parse(markdown);

const websiteHtmlPreviewAdapterOptions = {
  prefScopeSelector: '#write, .document-viewer',
  enableSourceAndCopy: false,
  acquireScrollLock: acquireBodyScrollLock,
  // Shared plugin types require a token object even though its runtime handles undefined.
  readThemeTokens: (): SandboxThemeTokens => readHostSandboxThemeTokens() ?? {},
  observeThemeTokens: (onChange: (tokens: SandboxThemeTokens) => void) =>
    observeHostSandboxThemeTokens((tokens) => onChange(tokens ?? {})),
};

export { syncHtmlPreviewTheme };

export function enhanceHtmlPreviewBlocks(
  container: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: { lazy?: boolean; debounceMs?: number },
): () => void {
  return enhanceSharedHtmlPreviewBlocks(container, initialTheme, {
    ...websiteHtmlPreviewAdapterOptions,
    lazy: options?.lazy,
    debounceMs: options?.debounceMs,
  });
}

export function htmlPreviewPlugin(options?: {
  themeMode?: SandboxThemeMode;
  summary?: boolean;
  lazy?: boolean;
  debounceMs?: number;
}): BytemdPlugin {
  return createHtmlPreviewPlugin({
    ...websiteHtmlPreviewAdapterOptions,
    themeMode: options?.themeMode,
    summary: options?.summary,
    lazy: options?.lazy,
    debounceMs: options?.debounceMs,
    parseMarkdown,
  }) as BytemdPlugin;
}
