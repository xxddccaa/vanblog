import { Viewer } from '@bytemd/react';
import gfm from '@bytemd/plugin-gfm';
import highlight from '@bytemd/plugin-highlight-ssr';
import math from '@bytemd/plugin-math-ssr';
import { customMermaidPlugin, normalizeMermaidThemeMode } from '../Editor/mermaidTheme';
import { cn } from '../Editor/locales';
import { customContainer } from '../Editor/plugins/customContainer';
import { customCodeBlock } from '../Editor/plugins/codeBlock';
import { LinkTarget } from '../Editor/plugins/linkTarget';
import { customMermaidExportPlugin } from '../Editor/plugins/mermaidExport';
import { htmlPreviewPlugin } from '../Editor/plugins/htmlPreview';
import rawHTML from '../Editor/rawHTML';
import { Heading } from '../Editor/plugins/heading';
import { smartCodeBlock } from '../Editor/plugins/smartCodeBlock';
import { useModel } from '@umijs/max';
import { useMemo, useEffect, useRef } from 'react';
import 'bytemd/dist/index.css';
import 'katex/dist/katex.css';
import '../../style/github-markdown.css';
import '../../style/code-light.css';
import '../../style/code-dark.css';
import '../../style/custom-container.css';
import '../../style/html-preview.css';
import { getMarkdownThemeId, useAdminMarkdownTheme } from '@/utils/markdownTheme';
import { resolveDocumentViewerLayout } from './layout';
import './index.less';
import { bracketMathPlugin } from '../Editor/plugins/bracketMath';

const sanitize = (schema) => {
  schema.protocols.src.push('data');
  schema.tagNames.push('center');
  schema.tagNames.push('iframe');
  schema.tagNames.push('script');
  schema.attributes['*'].push('style');
  schema.attributes['*'].push('src');
  schema.attributes['*'].push('scrolling');
  schema.attributes['*'].push('border');
  schema.attributes['*'].push('frameborder');
  schema.attributes['*'].push('framespacing');
  schema.attributes['*'].push('allowfullscreen');
  schema.attributes.code = Array.from(
    new Set([
      ...(schema.attributes.code || []),
      'dataVbHtmlPreview',
      'dataVbHtmlTitle',
      'dataVbHtmlHeight',
      'data-vb-html-preview',
      'data-vb-html-title',
      'data-vb-html-height',
    ]),
  );
  schema.strip = [];
  return schema;
};

export default function DocumentViewer(props) {
  const { value, codeMaxLines = 15, themeConfig, scrollContainer = 'self', previewMode } = props;
  const { initialState } = useModel('@@initialState');
  const navTheme = initialState.settings.navTheme;
  const themeClass = navTheme.toLowerCase().includes('dark') ? 'dark' : 'light';
  const mermaidThemeMode = normalizeMermaidThemeMode(themeClass);
  const viewerRef = useRef(null);
  const resolvedThemeConfig = useAdminMarkdownTheme(
    themeConfig,
    initialState?.adminThemeConfig ?? null,
    previewMode,
  );
  const lightThemeId = getMarkdownThemeId(resolvedThemeConfig.markdownLightThemeUrl);
  const darkThemeId = getMarkdownThemeId(resolvedThemeConfig.markdownDarkThemeUrl);
  const layout = useMemo(() => resolveDocumentViewerLayout(scrollContainer), [scrollContainer]);

  const plugins = useMemo(() => {
    return [
      // 必须排在 customContainer 之前，否则公式原文的 offset 会被切断
      bracketMathPlugin(),
      customContainer(),
      gfm({ locale: cn }),
      highlight(),
      math({
        locale: cn,
        katexOptions: {
          strict: false,
          throwOnError: false,
        },
      }),
      customMermaidPlugin(mermaidThemeMode),
      customMermaidExportPlugin(mermaidThemeMode),
      htmlPreviewPlugin(mermaidThemeMode, { debounceMs: 350 }),
      customCodeBlock(codeMaxLines),
      LinkTarget(),
      rawHTML(),
      Heading(),
      smartCodeBlock(),
    ];
  }, [codeMaxLines, mermaidThemeMode]);

  // 确保样式在渲染后正确应用
  useEffect(() => {
    const timer = setTimeout(() => {
      if (viewerRef.current) {
        // 强制重新应用样式类
        const viewer = viewerRef.current;
        viewer.className = `document-viewer ${themeClass} ${layout.className}`.trim();

        // 确保代码块相关样式正确应用
        const codeBlocks = viewer.querySelectorAll('.code-block-wrapper');
        codeBlocks.forEach((block) => {
          const toggleBtn = block.querySelector('.code-toggle-btn');
          const contentWrapper = block.querySelector('.code-content-wrapper');
          const codeElement = block.querySelector('code');

          if (toggleBtn && contentWrapper && codeElement) {
            // 重新检查是否需要折叠
            const codeText = codeElement.textContent || '';
            const lines = codeText.trim().split('\n');
            const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
            const shouldCollapse =
              lines.length > codeMaxLines || nonEmptyLines.length > Math.max(codeMaxLines - 3, 5);

            if (shouldCollapse) {
              contentWrapper.classList.add('code-collapsed');
              toggleBtn.classList.add('code-collapsed');
              toggleBtn.title = '展开代码';
              toggleBtn.setAttribute('aria-label', '展开代码');
              toggleBtn.style.display = 'inline-flex';

              // 动态设置折叠高度
              const lineHeight = 1.4;
              const padding = 1; // 额外的padding
              const maxHeight = codeMaxLines * lineHeight + padding + 'em';
              contentWrapper.style.setProperty('--code-max-height', maxHeight);
              contentWrapper.style.maxHeight = maxHeight;
            } else {
              toggleBtn.style.display = 'none';
            }
          }
        });
      }
    }, 100); // 延迟100ms确保DOM完全渲染

    return () => clearTimeout(timer);
  }, [codeMaxLines, layout.className, themeClass, value]);

  return (
    <div
      ref={viewerRef}
      className={`document-viewer ${themeClass} ${layout.className}`.trim()}
      data-admin-preview-mode={resolvedThemeConfig.previewMode}
      data-vb-markdown-light-theme-id={lightThemeId || undefined}
      data-vb-markdown-dark-theme-id={darkThemeId || undefined}
      style={layout.style}
    >
      <Viewer
        key={`document-viewer-${mermaidThemeMode}`}
        value={value || ''}
        plugins={plugins}
        sanitize={sanitize}
      />
    </div>
  );
}
