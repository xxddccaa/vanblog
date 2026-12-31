import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';
import { sanitizeDiagramSvg } from './sanitize.js';

export const CUSTOM_CONTAINER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 1024 1024"><path d="M157.4 966.004a99.435 99.435 0 0 1-99.334-99.287V668.09a99.468 99.468 0 0 1 99.333-99.287h709.323a99.425 99.425 0 0 1 99.282 99.287v198.626a99.393 99.393 0 0 1-99.282 99.287zm-14.2-297.913v198.626a14.234 14.234 0 0 0 14.2 14.199h709.322a14.233 14.233 0 0 0 14.199-14.2V668.092a14.266 14.266 0 0 0-14.2-14.199H157.4a14.266 14.266 0 0 0-14.198 14.2zm14.2-212.824a99.436 99.436 0 0 1-99.334-99.288V157.353a99.468 99.468 0 0 1 99.333-99.287h709.323a99.424 99.424 0 0 1 99.282 99.287V355.98a99.393 99.393 0 0 1-99.282 99.287zM143.2 157.353V355.98a14.233 14.233 0 0 0 14.2 14.199h709.32a14.233 14.233 0 0 0 14.2-14.2V157.354a14.266 14.266 0 0 0-14.2-14.199H157.4a14.267 14.267 0 0 0-14.198 14.2z"/></svg>';

export const CUSTOM_CONTAINER_ACTIONS = [
  {
    title: 'info',
    code: ':::info{title="相关信息"}\n相关信息\n:::',
  },
  {
    title: 'note',
    code: ':::note{title="注"}\n注\n:::',
  },
  {
    title: 'warning',
    code: ':::warning{title="注意"}\n注意\n:::',
  },
  {
    title: 'danger',
    code: ':::danger{title="警告"}\n警告\n:::',
  },
  {
    title: 'tip',
    code: ':::tip{title="提示"}\n提示\n:::',
  },
] as const;

export const CUSTOM_CONTAINER_TITLE: Record<string, string> = {
  note: '注',
  info: '相关信息',
  important: '重要',
  warning: '注意',
  danger: '警告',
  tip: '提示',
};

const CALLOUT_KIND_MAP: Record<string, { containerType: string; defaultTitle: string }> = {
  NOTE: { containerType: 'note', defaultTitle: 'Note' },
  TIP: { containerType: 'tip', defaultTitle: 'Tip' },
  IMPORTANT: { containerType: 'important', defaultTitle: 'Important' },
  WARNING: { containerType: 'warning', defaultTitle: 'Warning' },
  CAUTION: { containerType: 'danger', defaultTitle: 'Caution' },
};

const CALLOUT_MARKER_REGEX = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]*))?(?:\n([\s\S]*))?$/i;

export function createBlockquoteCalloutRemarkPlugin(options?: { injectTitleNode?: boolean }) {
  const injectTitleNode = options?.injectTitleNode !== false;

  return () => (tree: any) => {
    visitTree(tree, 'blockquote', (node: any) => {
      if (!Array.isArray(node.children) || node.children.length === 0) {
        return;
      }
      const firstChild = node.children[0];
      if (!firstChild || firstChild.type !== 'paragraph' || !Array.isArray(firstChild.children) || firstChild.children.length === 0) {
        return;
      }
      const firstInline = firstChild.children[0];
      if (!firstInline || firstInline.type !== 'text' || typeof firstInline.value !== 'string') {
        return;
      }

      const match = firstInline.value.match(CALLOUT_MARKER_REGEX);
      if (!match) {
        return;
      }

      const kind = match[1].toUpperCase();
      const mapping = CALLOUT_KIND_MAP[kind];
      if (!mapping) {
        return;
      }

      const explicitTitle = (match[2] || '').trim();
      const trailingText = match[3] ?? '';
      const title = explicitTitle || mapping.defaultTitle;

      // Strip the [!KIND] marker line from the first paragraph, keeping any remaining inline nodes.
      if (trailingText) {
        firstInline.value = trailingText;
      } else {
        firstChild.children.shift();
        if (firstChild.children[0]?.type === 'break') {
          firstChild.children.shift();
        }
        if (firstChild.children.length === 0) {
          node.children.shift();
        }
      }

      const data = (node.data ??= {});
      data.hName = 'div';
      data.hProperties = {
        class: `custom-container ${mapping.containerType} vb-callout vb-callout--${kind.toLowerCase()}`,
        type: title,
      };

      if (injectTitleNode) {
        const titleParagraph = {
          type: 'paragraph',
          data: {
            hProperties: {
              class: `custom-container-title ${mapping.containerType}`,
            },
          },
          children: [
            {
              type: 'text',
              value: title,
            },
          ],
        };
        node.children = [titleParagraph, ...node.children];
      }
    });
  };
}

export interface CustomContainerRemarkOptions {
  injectTitleNode?: boolean;
  restoreInlineDirectives?: boolean;
}

export interface CustomContainerOptions extends CustomContainerRemarkOptions {
  remarkDirective?: any;
  withActions?: boolean;
  viewerEffect?: MarkdownBytemdPlugin['viewerEffect'];
}

export function createCustomContainerRemarkPlugin(options?: CustomContainerRemarkOptions) {
  const injectTitleNode = options?.injectTitleNode !== false;
  const restoreInlineDirectives = options?.restoreInlineDirectives !== false;

  return () => (tree: any, file: any) => {
    const source = String(file?.value ?? '');
    visitTree(tree, (node: any) => {
      if (
        node.type === 'textDirective' ||
        node.type === 'leafDirective' ||
        node.type === 'containerDirective'
      ) {
        // Restore inline text/leaf directives (for example `:GPT`) back to literal text so
        // remark-directive does not turn them into empty block divs and drop source characters.
        if (
          restoreInlineDirectives &&
          (node.type === 'textDirective' || node.type === 'leafDirective')
        ) {
          const start = node.position?.start?.offset;
          const end = node.position?.end?.offset;
          if (typeof start === 'number' && typeof end === 'number') {
            const raw = source.slice(start, end);
            node.type = 'text';
            node.value = raw;
            delete node.children;
            delete node.name;
            delete node.attributes;
            delete node.data;
          }
          return;
        }
        if (node.type === 'containerDirective') {
          const { attributes, name: tagName } = node;
          const data = (node.data ??= {});
          const title = attributes?.title || CUSTOM_CONTAINER_TITLE[tagName];
          const cls = `custom-container ${tagName}`;

          data.hName = 'div';
          data.hProperties = {
            class: cls,
            type: title,
          };

          if (injectTitleNode) {
            const toAppendP = {
              type: 'paragraph',
              data: {
                hProperties: {
                  class: `custom-container-title ${tagName}`,
                },
              },
              children: [
                {
                  type: 'text',
                  value: title,
                },
              ],
            };
            node.children = [toAppendP, ...node.children];
          }
        }
      }
    });
  };
}

export function enhanceCustomContainerTitles(
  markdownBody: HTMLElement,
  icons: Record<string, string>,
): void {
  const elements = markdownBody.querySelectorAll('.custom-container');

  elements.forEach((element) => {
    // Check direct children only so nested containers with titles do not suppress the outer title.
    const hasTitle = Array.from(element.children).some((child) =>
      child.classList.contains('custom-container-title'),
    );
    if (hasTitle) {
      return;
    }
    const type =
      Array.from(element.classList).find(
        (cls) => cls !== 'custom-container' && !cls.startsWith('vb-callout'),
      ) || '';
    const title = element.getAttribute('type') ?? '';
    const safeType = type.replace(/[^a-zA-Z0-9_-]/g, '');
    const titleEl = document.createElement('p');

    titleEl.className = safeType ? `custom-container-title ${safeType}` : 'custom-container-title';

    const icon = Object.prototype.hasOwnProperty.call(icons, type) ? icons[type] : '';
    if (icon) {
      titleEl.innerHTML = sanitizeDiagramSvg(icon);
    }

    // Assign directive titles via textContent to prevent HTML or script injection.
    const titleTextEl = document.createElement('span');
    titleTextEl.textContent = title;
    titleEl.appendChild(titleTextEl);

    element.insertBefore(titleEl, element.firstChild);
  });
}

export function createCustomContainerActions(): NonNullable<MarkdownBytemdPlugin['actions']> {
  return [
    {
      title: '自定义高亮块',
      icon: CUSTOM_CONTAINER_ICON,
      cheatsheet: ':::info{title="标题"}',
      handler: {
        type: 'dropdown',
        actions: CUSTOM_CONTAINER_ACTIONS.map(({ title, code }) => ({
          title,
          handler: {
            type: 'action',
            click: ({ editor, appendBlock, codemirror }: any) => {
              const { line } = appendBlock(code);

              editor.setSelection(codemirror.Pos(line + 1, 0), codemirror.Pos(line + 1));
              editor.focus();
            },
          },
        })),
      },
    },
  ];
}

export function customContainer(options?: CustomContainerOptions): MarkdownBytemdPlugin {
  return {
    remark: (processor) => {
      const withDirective = options?.remarkDirective
        ? processor.use(options.remarkDirective)
        : processor;
      return withDirective
        .use(createCustomContainerRemarkPlugin(options) as any)
        .use(createBlockquoteCalloutRemarkPlugin(options) as any);
    },
    ...(options?.viewerEffect ? { viewerEffect: options.viewerEffect } : {}),
    ...(options?.withActions ? { actions: createCustomContainerActions() } : {}),
  };
}
