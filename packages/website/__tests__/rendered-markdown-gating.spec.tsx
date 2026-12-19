// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeContext } from '../utils/themeContext';

const enhanceCodeBlocks = vi.fn(() => () => {});
const bindHeadingAnchors = vi.fn();
const enhanceImages = vi.fn(() => () => {});
const renderMermaidBlocks = vi.fn(async () => {});
const enhanceMermaidExportControls = vi.fn();
const renderDiagramBlocks = vi.fn(async () => {});

vi.mock('../components/Markdown/codeBlock', () => ({ enhanceCodeBlocks }));
vi.mock('../components/Markdown/heading', () => ({ bindHeadingAnchors }));
vi.mock('../components/Markdown/img', () => ({ enhanceImages }));
vi.mock('../components/Markdown/mermaidTheme', () => ({ renderMermaidBlocks }));
vi.mock('../components/Markdown/mermaidExport', () => ({ enhanceMermaidExportControls }));
vi.mock('../components/Markdown/diagrams/renderDiagramBlocks', () => ({ renderDiagramBlocks }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('RenderedMarkdown enhancement gating and static bundle boundary', () => {
  let root: Root | undefined;

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('skips all enhancement modules when rendered HTML contains plain prose only', async () => {
    const { default: RenderedMarkdown } = await import('../components/RenderedMarkdown');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <ThemeContext.Provider value={{ theme: 'light', setTheme: () => {} }}>
          <RenderedMarkdown html="<p>Plain article summary without special blocks.</p>" />
        </ThemeContext.Provider>,
      );
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(enhanceCodeBlocks).not.toHaveBeenCalled();
    expect(bindHeadingAnchors).not.toHaveBeenCalled();
    expect(enhanceImages).not.toHaveBeenCalled();
    expect(renderMermaidBlocks).not.toHaveBeenCalled();
    expect(enhanceMermaidExportControls).not.toHaveBeenCalled();
    expect(renderDiagramBlocks).not.toHaveBeenCalled();
  });

  it('only invokes the enhancement modules matching present DOM selectors', async () => {
    const { default: RenderedMarkdown } = await import('../components/RenderedMarkdown');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <ThemeContext.Provider value={{ theme: 'dark', setTheme: () => {} }}>
          <RenderedMarkdown
            html='<h2 class="markdown-heading" data-id="Intro">Intro</h2><p>Body</p>'
            codeMaxLines={20}
          />
        </ThemeContext.Provider>,
      );
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(bindHeadingAnchors).toHaveBeenCalledTimes(1);
    expect(enhanceCodeBlocks).not.toHaveBeenCalled();
    expect(enhanceImages).not.toHaveBeenCalled();
    expect(renderMermaidBlocks).not.toHaveBeenCalled();
    expect(renderDiagramBlocks).not.toHaveBeenCalled();
  });

  it('imports normalizeMermaidThemeMode from themeMode instead of statically pulling mermaidTheme', () => {
    const renderedMarkdownSource = readFileSync(
      new URL('../components/RenderedMarkdown/index.tsx', import.meta.url),
      'utf8',
    );
    const htmlViewerSource = readFileSync(
      new URL('../components/HtmlArticleViewer/index.tsx', import.meta.url),
      'utf8',
    );

    expect(renderedMarkdownSource).toContain("from '../Markdown/themeMode'");
    expect(renderedMarkdownSource).not.toMatch(/import\s+\{[^}]*\}\s+from\s+['"]\.\.\/Markdown\/mermaidTheme['"]/);
    expect(htmlViewerSource).toContain("from '../Markdown/themeMode'");
    expect(htmlViewerSource).not.toContain('mermaidTheme');
  });
});
