import type { BytemdEditorContext, BytemdPlugin } from 'bytemd';

export interface SlashCommandItem {
  id: string;
  label: string;
  keywords: string[];
  description: string;
  snippet?: string;
  action?: 'media-gallery';
}

export const SLASH_COMMAND_ITEMS: SlashCommandItem[] = [
  {
    id: 'callout-note',
    label: '提示框 Note',
    keywords: ['note', 'callout', '提示', 'info'],
    description: '插入 [!NOTE] 引用提示框',
    snippet: '> [!NOTE]\n> 在此输入提示内容\n',
  },
  {
    id: 'callout-tip',
    label: '技巧框 Tip',
    keywords: ['tip', 'callout', '技巧', '建议'],
    description: '插入 [!TIP] 技巧提示框',
    snippet: '> [!TIP]\n> 在此输入技巧说明\n',
  },
  {
    id: 'callout-warning',
    label: '警告框 Warning',
    keywords: ['warning', 'warn', 'callout', '警告', '注意'],
    description: '插入 [!WARNING] 警告提示框',
    snippet: '> [!WARNING]\n> 在此输入注意事项\n',
  },
  {
    id: 'mermaid',
    label: 'Mermaid 流程图',
    keywords: ['mermaid', 'diagram', 'flow', '流程图'],
    description: '插入 Mermaid 流程图代码块',
    snippet: '```mermaid\nflowchart LR\n  A[开始] --> B[处理] --> C[完成]\n```\n',
  },
  {
    id: 'wavedrom',
    label: 'WaveDrom 时序图',
    keywords: ['wavedrom', 'wave', 'timing', '时序图'],
    description: '插入 WaveDrom 波形时序图',
    snippet:
      '```wavedrom\n{ "signal": [{ "name": "clk", "wave": "p....." }, { "name": "req", "wave": "0.1..0" }] }\n```\n',
  },
  {
    id: 'html-preview',
    label: 'HTML 实时预览块',
    keywords: ['html', 'preview', 'sandbox', '预览'],
    description: '插入沙箱 HTML 实时预览块',
    snippet:
      '```html-preview\n<div style="padding: 16px; border-radius: 8px; border: 1px solid #cbd5e1;">\n  <strong>HTML 实时预览示例</strong>\n</div>\n```\n',
  },
  {
    id: 'code-title',
    label: '带标题高亮代码块',
    keywords: ['code', 'highlight', 'title', '代码'],
    description: '插入带文件名与行高亮的代码块',
    snippet: '```ts title="example.ts" {2}\nexport function greet(name: string) {\n  return `Hello, ${name}`;\n}\n```\n',
  },
  {
    id: 'table',
    label: 'Markdown 表格',
    keywords: ['table', 'grid', '表格'],
    description: '插入 3 列表格模板',
    snippet: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n',
  },
  {
    id: 'math',
    label: 'KaTeX 数学公式',
    keywords: ['math', 'katex', 'latex', '公式'],
    description: '插入块级数学公式',
    snippet: '$$\nE = mc^2\n$$\n',
  },
  {
    id: 'media-gallery',
    label: '从图片库插入图片',
    keywords: ['image', 'img', 'media', 'gallery', '图片', '图库'],
    description: '打开媒体库选择或上传图片',
    action: 'media-gallery',
  },
];

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const normalized = String(query || '').trim().toLowerCase();
  if (!normalized) {
    return SLASH_COMMAND_ITEMS;
  }
  return SLASH_COMMAND_ITEMS.filter(
    (item) =>
      item.id.toLowerCase().includes(normalized) ||
      item.label.toLowerCase().includes(normalized) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
  );
}

const SLASH_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`;

const GALLERY_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>`;

export function insertMarkdownAtCursor(ctx: BytemdEditorContext, snippet: string) {
  const cm = ctx.editor;
  const cursor = cm.getCursor();
  cm.replaceRange(snippet, cursor, cursor);
  cm.focus();
}

export function mediaGalleryPlugin(
  onOpenGallery: (insertSnippet: (markdown: string) => void) => void,
): BytemdPlugin {
  return {
    actions: [
      {
        title: '从图片库插入',
        icon: GALLERY_ICON,
        handler: {
          type: 'action',
          click(ctx) {
            onOpenGallery((markdown: string) => {
              insertMarkdownAtCursor(ctx, markdown);
            });
          },
        },
      },
    ],
  };
}

export function slashCommandsPlugin(
  onOpenGallery?: (insertSnippet: (markdown: string) => void) => void,
): BytemdPlugin {
  return {
    actions: [
      {
        title: '快捷插入 (/ 命令)',
        icon: SLASH_ICON,
        handler: {
          type: 'dropdown',
          actions: SLASH_COMMAND_ITEMS.map((item) => ({
            title: item.label,
            handler: {
              type: 'action',
              click(ctx) {
                if (item.action === 'media-gallery' && onOpenGallery) {
                  onOpenGallery((markdown) => insertMarkdownAtCursor(ctx, markdown));
                  return;
                }
                if (item.snippet) {
                  insertMarkdownAtCursor(ctx, item.snippet);
                }
              },
            },
          })),
        },
      },
    ],
    editorEffect(ctx) {
      const cm = ctx.editor as any;
      if (!cm || typeof cm.on !== 'function') {
        return;
      }

      let menuEl: HTMLDivElement | null = null;
      let activeIndex = 0;
      let currentItems: SlashCommandItem[] = [];
      let slashRange: { line: number; fromCh: number; toCh: number } | null = null;

      const closeMenu = () => {
        if (menuEl && menuEl.parentNode) {
          menuEl.parentNode.removeChild(menuEl);
        }
        menuEl = null;
        slashRange = null;
        currentItems = [];
        activeIndex = 0;
      };

      const applyCommand = (item: SlashCommandItem) => {
        const range = slashRange;
        closeMenu();
        if (range) {
          cm.replaceRange(
            '',
            { line: range.line, ch: range.fromCh },
            { line: range.line, ch: range.toCh },
          );
        }
        if (item.action === 'media-gallery' && onOpenGallery) {
          onOpenGallery((markdown) => insertMarkdownAtCursor(ctx, markdown));
          return;
        }
        if (item.snippet) {
          insertMarkdownAtCursor(ctx, item.snippet);
        }
      };

      const renderMenu = () => {
        if (!slashRange || currentItems.length === 0) {
          closeMenu();
          return;
        }
        if (!menuEl) {
          menuEl = document.createElement('div');
          menuEl.setAttribute('data-testid', 'slash-command-menu');
          menuEl.style.position = 'fixed';
          menuEl.style.zIndex = '1060';
          menuEl.style.minWidth = '240px';
          menuEl.style.maxWidth = '320px';
          menuEl.style.maxHeight = '280px';
          menuEl.style.overflowY = 'auto';
          menuEl.style.padding = '4px';
          menuEl.style.borderRadius = '8px';
          menuEl.style.border = '1px solid rgba(148, 163, 184, 0.35)';
          menuEl.style.boxShadow = '0 10px 28px rgba(15, 23, 42, 0.18)';
          menuEl.style.background = document.documentElement.classList.contains('dark')
            ? '#1e293b'
            : '#ffffff';
          menuEl.style.color = document.documentElement.classList.contains('dark')
            ? '#f8fafc'
            : '#0f172a';
          document.body.appendChild(menuEl);
        }

        const coords =
          typeof cm.cursorCoords === 'function' ? cm.cursorCoords(true, 'window') : null;
        if (coords) {
          menuEl.style.left = `${Math.min(coords.left, Math.max(12, window.innerWidth - 280))}px`;
          menuEl.style.top = `${Math.min(coords.bottom + 6, Math.max(12, window.innerHeight - 290))}px`;
        }

        menuEl.innerHTML = '';
        currentItems.forEach((item, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.style.display = 'flex';
          btn.style.flexDirection = 'column';
          btn.style.width = '100%';
          btn.style.textAlign = 'left';
          btn.style.border = '0';
          btn.style.borderRadius = '6px';
          btn.style.padding = '6px 10px';
          btn.style.cursor = 'pointer';
          btn.style.color = 'inherit';
          btn.style.background =
            idx === activeIndex ? 'rgba(59, 130, 246, 0.16)' : 'transparent';

          const titleEl = document.createElement('span');
          titleEl.textContent = item.label;
          titleEl.style.fontSize = '13px';
          titleEl.style.fontWeight = '500';

          const descEl = document.createElement('span');
          descEl.textContent = item.description;
          descEl.style.fontSize = '11px';
          descEl.style.opacity = '0.72';

          btn.appendChild(titleEl);
          btn.appendChild(descEl);
          btn.onmousedown = (event) => {
            event.preventDefault();
            applyCommand(item);
          };
          menuEl!.appendChild(btn);
        });
      };

      const checkTrigger = () => {
        const cursor = cm.getCursor();
        const lineText = String(cm.getLine(cursor.line) || '');
        const beforeCursor = lineText.slice(0, cursor.ch);
        // Trigger only when `/` is at the start of a line or preceded by whitespace, avoiding URLs.
        const match = beforeCursor.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
        if (!match) {
          closeMenu();
          return;
        }
        const query = match[1] || '';
        const items = filterSlashCommands(query);
        if (items.length === 0) {
          closeMenu();
          return;
        }
        const slashOffset = beforeCursor.lastIndexOf('/');
        slashRange = { line: cursor.line, fromCh: slashOffset, toCh: cursor.ch };
        currentItems = items;
        activeIndex = Math.min(activeIndex, items.length - 1);
        renderMenu();
      };

      const handleKeyDown = (_instance: any, event: KeyboardEvent) => {
        if (!menuEl || currentItems.length === 0) {
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          activeIndex = (activeIndex + 1) % currentItems.length;
          renderMenu();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
          renderMenu();
        } else if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          applyCommand(currentItems[activeIndex]);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeMenu();
        }
      };

      const handleBlur = () => {
        window.setTimeout(closeMenu, 150);
      };

      cm.on('cursorActivity', checkTrigger);
      cm.on('keydown', handleKeyDown);
      cm.on('blur', handleBlur);

      return () => {
        closeMenu();
        cm.off('cursorActivity', checkTrigger);
        cm.off('keydown', handleKeyDown);
        cm.off('blur', handleBlur);
      };
    },
  };
}
