'use client';

import '../../styles/markdown-content.css';
import React, { useMemo, useRef } from 'react';
import { ALL_DIAGRAM_LANGUAGES } from '../Markdown/diagrams/types';
import { normalizeMermaidThemeMode } from '../Markdown/themeMode';
import { enhanceKatexTagSpace } from '../Markdown/katexTagSpace';
import { ThemeContext } from '../../utils/themeContext';

const DIAGRAM_BLOCK_SELECTOR = `${ALL_DIAGRAM_LANGUAGES.map(
  (lang) => `pre > code.language-${lang}`,
).join(', ')}, .vb-diagram-container[data-diagram-source]`;

function RenderedMarkdownEnhancer({
  containerRef,
  codeMaxLines,
  html,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  codeMaxLines: number;
  html: string;
}) {
  const { theme } = React.useContext(ThemeContext);
  const themeRef = useRef(normalizeMermaidThemeMode(theme));
  themeRef.current = normalizeMermaidThemeMode(theme);

  React.useEffect(() => {
    const markdownBody = containerRef.current;
    if (!markdownBody) {
      return;
    }
    return enhanceKatexTagSpace(markdownBody);
  }, [containerRef, html]);

  React.useEffect(() => {
    const markdownBody = containerRef.current;
    if (!markdownBody) {
      return;
    }
    if (!markdownBody.querySelector('pre > code[data-vb-html-preview="true"]')) {
      return;
    }

    let disposed = false;
    let cleanupHtmlPreview: (() => void) | null = null;

    void import('../Markdown/htmlPreview')
      .then(({ enhanceHtmlPreviewBlocks }) => {
        if (disposed || !containerRef.current) {
          return;
        }
        cleanupHtmlPreview = enhanceHtmlPreviewBlocks(markdownBody, themeRef.current, {
          lazy: true,
        });
      })
      .catch((error) => {
        if (!disposed) console.error('HTML preview enhancement failed', error);
      });

    return () => {
      disposed = true;
      cleanupHtmlPreview?.();
    };
  }, [containerRef, html]);

  React.useEffect(() => {
    const markdownBody = containerRef.current;
    if (!markdownBody || !markdownBody.querySelector('.vb-html-preview-card')) {
      return;
    }

    let disposed = false;
    const nextTheme = normalizeMermaidThemeMode(theme);
    void import('../Markdown/htmlPreview').then(({ syncHtmlPreviewTheme }) => {
      if (!disposed && containerRef.current) {
        syncHtmlPreviewTheme(markdownBody, nextTheme);
      }
    });

    return () => {
      disposed = true;
    };
  }, [containerRef, theme]);

  // Bind theme-independent Markdown enhancements once per HTML/codeMaxLines update so
  // light/dark toggles do not tear down code controls, heading anchors, or medium-zoom.
  React.useEffect(() => {
    const markdownBody = containerRef.current;
    if (!markdownBody) {
      return;
    }

    const hasCodeBlocks = Boolean(markdownBody.querySelector('.code-block-wrapper'));
    const hasHeadings = Boolean(markdownBody.querySelector('.markdown-heading'));
    const hasImages = Boolean(markdownBody.querySelector('.img-zoom'));

    if (!hasCodeBlocks && !hasHeadings && !hasImages) {
      return;
    }

    let disposed = false;
    const cleanups: Array<() => void> = [];

    const applyStaticEnhancements = async () => {
      if (hasCodeBlocks || hasHeadings) {
        const [codeBlockMod, headingMod] = await Promise.all([
          hasCodeBlocks ? import('../Markdown/codeBlock') : Promise.resolve(null),
          hasHeadings ? import('../Markdown/heading') : Promise.resolve(null),
        ]);

        if (disposed || !containerRef.current) {
          return;
        }

        if (codeBlockMod) {
          cleanups.push(codeBlockMod.enhanceCodeBlocks(markdownBody, codeMaxLines));
        }
        if (headingMod) {
          headingMod.bindHeadingAnchors(markdownBody);
        }
      }

      if (hasImages) {
        const { enhanceImages } = await import('../Markdown/img');
        if (!disposed && containerRef.current) {
          cleanups.push(enhanceImages(markdownBody));
        }
      }
    };

    void applyStaticEnhancements().catch((error) => {
      if (!disposed) console.error('Markdown enhancement failed', error);
    });

    return () => {
      disposed = true;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [codeMaxLines, containerRef, html]);

  // Re-render only theme-sensitive diagrams (Mermaid / WaveDrom) when theme changes.
  React.useEffect(() => {
    const markdownBody = containerRef.current;
    if (!markdownBody) {
      return;
    }

    const hasMermaid = Boolean(
      markdownBody.querySelector('pre > code.language-mermaid') ||
        markdownBody.querySelector('.bytemd-mermaid, .mermaid'),
    );
    const hasDiagrams = Boolean(markdownBody.querySelector(DIAGRAM_BLOCK_SELECTOR));

    if (!hasMermaid && !hasDiagrams) {
      return;
    }

    let disposed = false;
    const diagramThemeMode = normalizeMermaidThemeMode(theme);

    const applyDiagramEnhancements = async () => {
      if (hasMermaid) {
        const [{ renderMermaidBlocks }, { enhanceMermaidExportControls }] = await Promise.all([
          import('../Markdown/mermaidTheme'),
          import('../Markdown/mermaidExport'),
        ]);

        if (disposed || !containerRef.current) {
          return;
        }

        await renderMermaidBlocks(markdownBody, diagramThemeMode, () => !disposed);
        if (!disposed && containerRef.current) {
          enhanceMermaidExportControls(markdownBody, diagramThemeMode);
        }
      }

      if (hasDiagrams) {
        const { renderDiagramBlocks } = await import('../Markdown/diagrams/renderDiagramBlocks');
        if (!disposed && containerRef.current) {
          await renderDiagramBlocks(markdownBody, diagramThemeMode, () => !disposed);
        }
      }
    };

    void applyDiagramEnhancements().catch((error) => {
      if (!disposed) console.error('Diagram enhancement failed', error);
    });

    return () => {
      disposed = true;
    };
  }, [containerRef, html, theme]);

  return null;
}

export default function RenderedMarkdown(props: {
  html: string;
  content?: string;
  codeMaxLines?: number;
  embedded?: boolean;
}) {
  const { theme } = React.useContext(ThemeContext);
  const containerRef = useRef<HTMLDivElement>(null);
  // Preserve enhanced DOM and user control state when only the theme changes.
  const innerHtml = useMemo(() => ({ __html: props.html }), [props.html]);
  const mermaidThemeMode = useMemo(() => normalizeMermaidThemeMode(theme), [theme]);

  return (
    <>
      <div
        ref={containerRef}
        id="write"
        className={`markdown-body${props.embedded ? ' vb-embedded-markdown' : ''}`}
        data-vb-mermaid-theme={mermaidThemeMode}
        dangerouslySetInnerHTML={innerHtml}
      />
      <RenderedMarkdownEnhancer
        containerRef={containerRef}
        codeMaxLines={props.codeMaxLines || 15}
        html={props.html}
      />
      <noscript />
    </>
  );
}
