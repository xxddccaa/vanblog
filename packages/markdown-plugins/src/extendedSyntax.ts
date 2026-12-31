import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';
import { appendEditorBlock, wrapInlineSelection } from './editorActions.js';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function remarkMarkSubSup() {
  return (tree: any) => {
    visitTree(tree, 'text', (node: any, index: number | undefined, parent: any) => {
      if (index === undefined || !parent) return;

      const value: string = node.value;
      // Match ==mark==, ~sub~, ^sup^ patterns
      const regex = /(?:==([^=]+)==|~([^~]+)~|\^([^^]+)\^)/g;
      let match: RegExpExecArray | null;
      const parts: any[] = [];
      let lastIndex = 0;

      while ((match = regex.exec(value)) !== null) {
        if (match.index > lastIndex) {
          parts.push({ type: 'text', value: value.slice(lastIndex, match.index) });
        }

        if (match[1]) {
          parts.push({
            type: 'html',
            value: `<mark>${escapeHtml(match[1])}</mark>`,
          });
        } else if (match[2]) {
          parts.push({
            type: 'html',
            value: `<sub>${escapeHtml(match[2])}</sub>`,
          });
        } else if (match[3]) {
          parts.push({
            type: 'html',
            value: `<sup>${escapeHtml(match[3])}</sup>`,
          });
        }

        lastIndex = match.index + match[0].length;
      }

      if (parts.length === 0) return;

      if (lastIndex < value.length) {
        parts.push({ type: 'text', value: value.slice(lastIndex) });
      }

      parent.children.splice(index, 1, ...parts);
    });
  };
}

const ABBR_DEF_LINE_REGEX = /^\*\[([^\]]+)\]:\s*(.+)$/;
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/;

function buildAbbreviationTermPattern(term: string): string {
  const escaped = escapeRegExp(term);
  const startsAsciiWord = ASCII_WORD_CHAR.test(term[0] || '');
  const endsAsciiWord = ASCII_WORD_CHAR.test(term[term.length - 1] || '');
  const prefix = startsAsciiWord ? '(?<![A-Za-z0-9_])' : '';
  const suffix = endsAsciiWord ? '(?![A-Za-z0-9_])' : '';
  return `${prefix}${escaped}${suffix}`;
}

export function remarkAbbreviation() {
  return (tree: any) => {
    const definitions = new Map<string, string>();

    visitTree(tree, 'paragraph', (node: any, index: number | undefined, parent: any) => {
      if (index === undefined || !parent) return;
      if (!node.children || node.children.length !== 1) return;
      const child = node.children[0];
      if (child.type !== 'text' || typeof child.value !== 'string') return;

      const lines = child.value.split(/\r?\n/);
      const remainingLines: string[] = [];
      let foundDef = false;
      for (const line of lines) {
        const match = line.match(ABBR_DEF_LINE_REGEX);
        if (match) {
          const key = match[1].trim();
          const desc = match[2].trim();
          if (key && desc) {
            definitions.set(key, desc);
            foundDef = true;
            continue;
          }
        }
        remainingLines.push(line);
      }

      if (!foundDef) {
        return;
      }

      if (remainingLines.every((line) => !line.trim())) {
        parent.children.splice(index, 1);
        return index as any;
      }
      child.value = remainingLines.join('\n');
    });

    if (definitions.size === 0) return;

    // Sort longest terms first so compound CJK/ASCII abbreviations match before shorter prefixes.
    const sortedKeys = Array.from(definitions.keys()).sort((a, b) => b.length - a.length);
    const pattern = new RegExp(
      `(${sortedKeys.map(buildAbbreviationTermPattern).join('|')})`,
      'g',
    );

    visitTree(tree, 'text', (node: any, index: number | undefined, parent: any) => {
      if (index === undefined || !parent) return;

      const value: string = node.value;
      let changed = false;
      const parts: any[] = [];
      let lastIndex = 0;

      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(value)) !== null) {
        if (match.index > lastIndex) {
          parts.push({ type: 'text', value: value.slice(lastIndex, match.index) });
        }
        const matchedTerm = match[1];
        const title = definitions.get(matchedTerm) || '';
        parts.push({
          type: 'html',
          value: `<abbr title="${escapeHtml(title)}">${escapeHtml(matchedTerm)}</abbr>`,
        });
        lastIndex = match.index + match[0].length;
        changed = true;
      }

      if (!changed) return;
      if (lastIndex < value.length) {
        parts.push({ type: 'text', value: value.slice(lastIndex) });
      }
      parent.children.splice(index, 1, ...parts);
    });
  };
}

export interface ExtendedSyntaxPluginOptions {
  withActions?: boolean;
}

const EXTENDED_SYNTAX_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path stroke="currentColor" stroke-linecap="round" stroke-width="2" d="M5 20h14"/></svg>';

const MARK_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m15 5 4 4-9 9H6v-4l9-9zM4 20h16"/></svg>';

const SUB_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6l8 10m0-10L4 16m11-1h3.5c.8 0 1.5.7 1.5 1.5 0 .6-.3 1.1-.8 1.3L15 20h5"/></svg>';

const SUP_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8l8 10m0-10L4 18m11-13h3.5c.8 0 1.5.7 1.5 1.5 0 .6-.3 1.1-.8 1.3L15 10h5"/></svg>';

const ABBR_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 17 9 7l4 10m-6.5-3h5M16 11h3m-3 4h3M5 20h14"/></svg>';

export function createExtendedSyntaxEditorActions(): NonNullable<MarkdownBytemdPlugin['actions']> {
  return [
    {
      title: '扩展行内语法',
      icon: EXTENDED_SYNTAX_ICON,
      handler: {
        type: 'dropdown',
        actions: [
          {
            title: '文字高亮',
            icon: MARK_ICON,
            cheatsheet: '==高亮==',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                wrapInlineSelection(ctx, '==');
                ctx.editor.focus();
              },
            },
          },
          {
            title: '下标',
            icon: SUB_ICON,
            // Escape tildes so GFM single-tilde strikethrough does not claim the syntax before remarkMarkSubSup runs.
            cheatsheet: '\\~下标\\~',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                wrapInlineSelection(ctx, '\\~');
                ctx.editor.focus();
              },
            },
          },
          {
            title: '上标',
            icon: SUP_ICON,
            cheatsheet: '^上标^',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                wrapInlineSelection(ctx, '^');
                ctx.editor.focus();
              },
            },
          },
          {
            title: '术语缩写',
            icon: ABBR_ICON,
            cheatsheet: '*[缩写]: 说明',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                const { editor, codemirror } = ctx;
                // Keep a trailing newline so definitions inserted between paragraphs stay in their own block.
                const line = appendEditorBlock(ctx, '*[HTML]: HyperText Markup Language\n');
                editor.setSelection(codemirror.Pos(line, 2), codemirror.Pos(line, 6));
                editor.focus();
              },
            },
          },
        ],
      },
    },
  ];
}

export function extendedSyntaxPlugin(
  options?: ExtendedSyntaxPluginOptions,
): MarkdownBytemdPlugin {
  return {
    remark: (processor) => processor.use(remarkMarkSubSup as any).use(remarkAbbreviation as any),
    ...(options?.withActions ? { actions: createExtendedSyntaxEditorActions() } : {}),
  };
}
