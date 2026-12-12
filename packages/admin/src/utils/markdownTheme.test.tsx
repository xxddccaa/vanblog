import { render, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { compileStyleConfig, STYLE_PRESETS } from '@vanblog/style-engine';
import { buildAdminMarkdownTokenCss, useAdminMarkdownTheme } from './markdownTheme';

function Harness({ config }: { config?: Parameters<typeof useAdminMarkdownTheme>[0] }) {
  useAdminMarkdownTheme(config);
  return <div className="document-viewer dark" />;
}

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('style[data-vanblog-admin-style-tokens="true"]').forEach((el) => {
    el.remove();
  });
});

describe('admin markdownTheme style-engine bridge', () => {
  it('bridges DocumentViewer and Bytemd preview vars from compiled style tokens', () => {
    const geekPreset = STYLE_PRESETS.find((item) => item.id === 'geek-terminal')!;
    const compiled = compileStyleConfig(geekPreset.config);
    const css = buildAdminMarkdownTokenCss(compiled);

    expect(css).toContain('.document-viewer.light');
    expect(css).toContain('.document-viewer.dark');
    expect(css).toContain('.document-viewer .markdown-body');
    expect(css).toContain('.document-viewer.dark .markdown-body');
    expect(css).toContain('.bytemd-preview .markdown-body');
    expect(css).toContain('--color-fg-default: var(--vb-color-ink);');
    expect(css).toContain('--color-canvas-default: var(--vb-color-surface);');
    expect(css).toContain('--vb-md-code-panel-bg: var(--vb-color-code-bg);');
    expect(css).toContain('--vb-md-code-added-text: #86efac;');
    expect(css).toContain('font-family: var(--vb-font-body) !important;');
    expect(css).toContain(compiled.darkVars['--vb-color-accent']);
    expect(css).toContain(compiled.surfaceVars['--vb-font-body']);
  });

  it('injects updated admin markdown token stylesheet when styleConfig changes', () => {
    const basePreset = STYLE_PRESETS.find((item) => item.id === 'forest-signal')!;
    const geekPreset = STYLE_PRESETS.find((item) => item.id === 'geek-terminal')!;
    const compiledBase = compileStyleConfig(basePreset.config);
    const compiledGeek = compileStyleConfig(geekPreset.config);

    const view = render(<Harness config={{ styleConfig: basePreset.config }} />);
    const styleEl = document.head.querySelector(
      'style[data-vanblog-admin-style-tokens="true"]',
    ) as HTMLStyleElement | null;

    expect(styleEl).not.toBeNull();
    expect(styleEl!.textContent).toContain(`--vb-color-bg: ${compiledBase.lightTokens.bg};`);

    view.rerender(<Harness config={{ styleConfig: geekPreset.config }} />);
    expect(styleEl!.textContent).toContain(`--vb-color-accent: ${compiledGeek.darkTokens.accent};`);
  });
});
