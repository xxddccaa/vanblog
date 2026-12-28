"use client";

import '../../styles/markdown-content.css';
import React, { useContext, useEffect, useMemo, useRef } from "react";
import { Viewer } from "@bytemd/react";
import gfm from '@bytemd/plugin-gfm';
import highlight from '@bytemd/plugin-highlight-ssr';
import math from '@bytemd/plugin-math-ssr';
import { customMermaidExportPlugin } from './mermaidExport';
import { customMermaidPlugin, normalizeMermaidThemeMode } from './mermaidTheme';
import { diagramPlugin } from './diagrams';
import { extendedSyntaxPlugin } from './extendedSyntax';
import { customContainer } from './customContainer';
import rawHTML from "./rawHTML";
import { customCodeBlock } from "./codeBlock";
import { LinkTarget } from "./linkTarget";
import { Heading } from "./heading";
import { Img } from "./img";
import { ThemeContext } from "../../utils/themeContext";
import { bracketMathPlugin } from "./bracketMath";
import { htmlPreviewPlugin } from "./htmlPreview";
import { configureMarkdownSanitizeSchema } from "./sanitize";
import { enhanceKatexTagSpace } from './katexTagSpace';

export default function ({
  content,
  codeMaxLines = 15,
  embedded = false,
}: {
  content: string;
  codeMaxLines?: number;
  embedded?: boolean;
}) {
  const { theme } = useContext(ThemeContext);
  const mermaidThemeMode = normalizeMermaidThemeMode(theme);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    return enhanceKatexTagSpace(wrapper);
  }, []);

  const plugins = useMemo(
    () => [
      rawHTML(),
      gfm(),
      highlight(),
      math({
        katexOptions: {
          strict: false,
          throwOnError: false,
        },
      }),
      bracketMathPlugin(),
      customMermaidPlugin(mermaidThemeMode),
      customMermaidExportPlugin(mermaidThemeMode),
      diagramPlugin(mermaidThemeMode),
      extendedSyntaxPlugin(),
      customContainer(),
      htmlPreviewPlugin({ themeMode: mermaidThemeMode }),
      customCodeBlock(codeMaxLines),
      LinkTarget(),
      Heading(),
      Img(),
    ],
    [codeMaxLines, mermaidThemeMode],
  );

  // 为了更好兼容常见编辑器（如外部 Markdown 主题通常以 #write 作为根容器），
  // 这里同时提供 id="write" 和 className="markdown-body"。
  return (
    <div
      ref={wrapperRef}
      id="write"
      className={`markdown-body${embedded ? ' vb-embedded-markdown' : ''}`}
      data-vb-mermaid-theme={mermaidThemeMode}
    >
      <Viewer
        key={`markdown-viewer-${mermaidThemeMode}`}
        value={content}
        plugins={plugins}
        remarkRehype={{ allowDangerousHtml: true }}
        sanitize={configureMarkdownSanitizeSchema}
      />
    </div>
  );
}
