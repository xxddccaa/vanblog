import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';
import { ALL_DIAGRAM_LANGUAGES } from './diagrams.js';

export type CodeActionIcon = 'copy' | 'wrap' | 'toggle';

export interface CodeBlockRehypeOptions {
  disableCollapse?: boolean;
  defaultWrapEnabled?: boolean;
  markInlineCode?: boolean;
}

export interface EnhanceCodeBlocksOptions {
  disableCollapse?: boolean;
  copyText?: (code: string) => void;
  onCopySuccess?: (code: string) => void;
}

export interface CodeBlockOptions extends CodeBlockRehypeOptions, EnhanceCodeBlocksOptions {
  maxLines?: number;
}

const createIconNode = (icon: CodeActionIcon) => {
  const svgProperties = {
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.6',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  };

  if (icon === 'copy') {
    return {
      type: 'element',
      tagName: 'svg',
      properties: svgProperties,
      children: [
        {
          type: 'element',
          tagName: 'rect',
          properties: {
            x: '5',
            y: '3',
            width: '8',
            height: '10',
            rx: '2',
          },
          children: [],
        },
        {
          type: 'element',
          tagName: 'path',
          properties: {
            d: 'M3.5 10.5H3A2 2 0 0 1 1 8.5v-6A2 2 0 0 1 3 0.5h5.5',
          },
          children: [],
        },
      ],
    };
  }

  if (icon === 'wrap') {
    return {
      type: 'element',
      tagName: 'svg',
      properties: svgProperties,
      children: [
        {
          type: 'element',
          tagName: 'path',
          properties: {
            d: 'M2 4h8a2 2 0 1 1 0 4H8',
          },
          children: [],
        },
        {
          type: 'element',
          tagName: 'path',
          properties: {
            d: 'M2 8h6',
          },
          children: [],
        },
        {
          type: 'element',
          tagName: 'path',
          properties: {
            d: 'M8 6.5L6 8l2 1.5',
          },
          children: [],
        },
        {
          type: 'element',
          tagName: 'path',
          properties: {
            d: 'M2 12h12',
          },
          children: [],
        },
      ],
    };
  }

  return {
    type: 'element',
    tagName: 'svg',
    properties: svgProperties,
    children: [
      {
        type: 'element',
        tagName: 'path',
        properties: {
          d: 'M4 6l4 4 4-4',
        },
        children: [],
      },
    ],
  };
};

const setWrapButtonState = (wrapBtn: HTMLElement, isWrapped: boolean) => {
  wrapBtn.classList.toggle('code-wrap-enabled', isWrapped);
  const label = isWrapped ? '取消自动换行' : '自动换行';
  wrapBtn.title = label;
  wrapBtn.setAttribute('aria-label', label);
  wrapBtn.setAttribute('aria-pressed', String(isWrapped));
};

const setToggleButtonState = (toggleBtn: HTMLElement, isCollapsed: boolean) => {
  toggleBtn.classList.toggle('code-collapsed', isCollapsed);
  const label = isCollapsed ? '展开代码' : '收起代码';
  toggleBtn.title = label;
  toggleBtn.setAttribute('aria-label', label);
  toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
};

export interface ParsedCodeFenceMeta {
  title?: string;
  highlightLines: number[];
  showLineNumbers: boolean;
}

export function parseCodeFenceMeta(rawMeta?: string | null): ParsedCodeFenceMeta {
  const meta = String(rawMeta || '').trim();
  if (!meta) {
    return { highlightLines: [], showLineNumbers: false };
  }

  let title: string | undefined;
  const quotedTitle = meta.match(/(?:^|\s)(?:title|filename)=(?:"([^"]+)"|'([^']+)')/i);
  if (quotedTitle) {
    title = (quotedTitle[1] || quotedTitle[2] || '').trim().slice(0, 120) || undefined;
  } else {
    const bareTitle = meta.match(/(?:^|\s)(?:title|filename)=([^\s{}]+)/i);
    if (bareTitle) {
      title = bareTitle[1].trim().slice(0, 120) || undefined;
    }
  }

  const lineSet = new Set<number>();
  const highlightMatch = meta.match(/\{([\d,\s-]+)\}/);
  if (highlightMatch) {
    for (const part of highlightMatch[1].split(',')) {
      if (lineSet.size >= 1000) break;
      const trimmed = part.trim();
      if (!trimmed) continue;
      const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const start = Math.max(1, parseInt(range[1], 10));
        const end = Math.min(start + 500, parseInt(range[2], 10));
        for (let line = start; line <= end && lineSet.size < 1000; line += 1) {
          lineSet.add(line);
        }
      } else if (/^\d+$/.test(trimmed)) {
        const line = parseInt(trimmed, 10);
        if (line >= 1 && line <= 100000) {
          lineSet.add(line);
        }
      }
    }
  }

  const showLineNumbers =
    /(?:^|\s)(?:showLineNumbers|lineNumbers|linenos)(?:\s|$)/i.test(meta) || lineSet.size > 0;

  return {
    ...(title ? { title } : {}),
    highlightLines: Array.from(lineSet).sort((a, b) => a - b),
    showLineNumbers,
  };
}

const VB_CODE_META_DATA_KEY = '__vbCodeBlockMeta';

function normalizeCodeKey(value: string): string {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
}

function extractHastText(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return String(node.value || '');
  if (Array.isArray(node.children)) {
    return node.children.map(extractHastText).join('');
  }
  return '';
}

export function createCodeBlockMetaRemarkPlugin() {
  return () => (tree: any, file: any) => {
    const metaQueues = new Map<string, ParsedCodeFenceMeta[]>();
    visitTree(tree, 'code', (node: any) => {
      if (!node || typeof node.meta !== 'string' || !node.meta.trim()) {
        return;
      }
      const lang = String(node.lang || '').trim().toLowerCase();
      if (lang === 'mermaid' || lang === 'html-preview' || ALL_DIAGRAM_LANGUAGES.includes(lang)) {
        return;
      }
      const parsed = parseCodeFenceMeta(node.meta);
      if (!parsed.title && parsed.highlightLines.length === 0 && !parsed.showLineNumbers) {
        return;
      }
      const key = `${lang}\0${normalizeCodeKey(node.value || '')}`;
      const queue = metaQueues.get(key);
      if (queue) {
        queue.push(parsed);
      } else {
        metaQueues.set(key, [parsed]);
      }
    });
    if (file && metaQueues.size > 0) {
      file.data = file.data || {};
      file.data[VB_CODE_META_DATA_KEY] = metaQueues;
    }
  };
}

function splitHastNodeByNewline(node: any): any[][] {
  if (!node) {
    return [[]];
  }
  if (node.type === 'text') {
    const parts = String(node.value || '').split('\n');
    return parts.map((part) => (part ? [{ type: 'text', value: part }] : []));
  }
  if (node.type === 'element' && Array.isArray(node.children)) {
    const lines = splitHastChildrenByNewline(node.children);
    return lines.map((lineChildren) =>
      lineChildren.length > 0
        ? [
            {
              type: 'element',
              tagName: node.tagName,
              properties: { ...(node.properties || {}) },
              children: lineChildren,
            },
          ]
        : [],
    );
  }
  return [[node]];
}

function splitHastChildrenByNewline(children: any[]): any[][] {
  const lines: any[][] = [[]];
  for (const child of children || []) {
    const childLines = splitHastNodeByNewline(child);
    lines[lines.length - 1].push(...childLines[0]);
    for (let i = 1; i < childLines.length; i += 1) {
      lines.push([...childLines[i]]);
    }
  }
  return lines;
}

function wrapCodeNodeLines(
  codeNode: any,
  highlightSet: Set<number>,
  showLineNumbers: boolean,
) {
  const lines = splitHastChildrenByNewline(codeNode.children || []);
  // Drop the trailing empty slice produced by a single trailing newline at EOF.
  if (lines.length > 1 && lines[lines.length - 1].length === 0) {
    lines.pop();
  }
  const wrappedChildren: any[] = [];
  lines.forEach((lineChildren, index) => {
    const lineNum = index + 1;
    const isHighlighted = highlightSet.has(lineNum);
    const classes = ['code-line'];
    if (isHighlighted) {
      classes.push('code-line--highlighted');
    }
    wrappedChildren.push({
      type: 'element',
      tagName: 'span',
      properties: {
        className: classes,
        dataLine: String(lineNum),
        ...(isHighlighted ? { dataHighlighted: 'true' } : {}),
      },
      children: lineChildren.length > 0 ? lineChildren : [{ type: 'text', value: '' }],
    });
    if (index < lines.length - 1) {
      wrappedChildren.push({ type: 'text', value: '\n' });
    }
  });
  codeNode.children = wrappedChildren;
  const existingClasses = Array.isArray(codeNode.properties?.className)
    ? [...codeNode.properties.className]
    : codeNode.properties?.className
      ? [String(codeNode.properties.className)]
      : [];
  if (showLineNumbers && !existingClasses.includes('code-has-line-numbers')) {
    existingClasses.push('code-has-line-numbers');
  }
  if (highlightSet.size > 0 && !existingClasses.includes('code-has-highlights')) {
    existingClasses.push('code-has-highlights');
  }
  codeNode.properties = {
    ...(codeNode.properties || {}),
    className: existingClasses,
  };
}

export function createCodeBlockRehypePlugin(options?: CodeBlockRehypeOptions) {
  const disableCollapse = Boolean(options?.disableCollapse);
  const defaultWrapEnabled = options?.defaultWrapEnabled !== false;
  const markInlineCode = options?.markInlineCode !== false;

  return () => (tree: any, file: any) => {
    const metaQueues = file?.data?.[VB_CODE_META_DATA_KEY] as
      | Map<string, ParsedCodeFenceMeta[]>
      | undefined;
    visitTree(tree, (node: any) => {
      if (node.type === 'element' && node.tagName === 'pre') {
        const oldChildren = JSON.parse(JSON.stringify(node.children));
        const codeNode = oldChildren.find((child: any) => child.tagName === 'code');
        if (!codeNode) return;
        const codeProperties = codeNode.properties || {};
        let language = '';
        if (codeProperties.className) {
          for (const each of codeProperties.className) {
            if (each.startsWith('language-')) {
              language = each.replace('language-', '');
              break;
            }
          }
        }
        if (language === 'mermaid') return;
        if (language.toLowerCase() === 'html-preview') return;
        if (ALL_DIAGRAM_LANGUAGES.includes(language)) return;

        let parsedMeta: ParsedCodeFenceMeta | undefined;
        if (metaQueues && metaQueues.size > 0) {
          const normalizedLang = language.trim().toLowerCase();
          const codeKey = `${normalizedLang}\0${normalizeCodeKey(extractHastText(codeNode))}`;
          const queue = metaQueues.get(codeKey);
          if (queue && queue.length > 0) {
            parsedMeta = queue.shift();
          }
        }
        const codeTitle = parsedMeta?.title || '';
        const highlightSet = new Set<number>(parsedMeta?.highlightLines || []);
        const showLineNumbers = Boolean(parsedMeta?.showLineNumbers) || highlightSet.size > 0;
        if (showLineNumbers || highlightSet.size > 0) {
          wrapCodeNodeLines(codeNode, highlightSet, showLineNumbers);
        }

        const codeCopyBtn = {
          type: 'element',
          tagName: 'button',
          properties: {
            type: 'button',
            class: 'code-copy-btn',
            title: '复制代码',
            'aria-label': '复制代码',
          },
          children: [createIconNode('copy')],
        };

        const wrapLabel = defaultWrapEnabled ? '取消自动换行' : '自动换行';
        const codeWrapBtn = {
          type: 'element',
          tagName: 'button',
          properties: {
            type: 'button',
            class: defaultWrapEnabled ? 'code-wrap-btn code-wrap-enabled' : 'code-wrap-btn',
            title: wrapLabel,
            'aria-label': wrapLabel,
            'aria-pressed': String(defaultWrapEnabled),
          },
          children: [createIconNode('wrap')],
        };

        const languageTag = {
          type: 'element',
          tagName: 'span',
          properties: {
            class: 'language-tag',
          },
          children: [
            {
              type: 'text',
              value: language,
            },
          ],
        };

        const headerChildren: any[] = [];
        if (codeTitle) {
          headerChildren.push({
            type: 'element',
            tagName: 'span',
            properties: {
              class: 'code-block-title',
              title: codeTitle,
            },
            children: [{ type: 'text', value: codeTitle }],
          });
        }
        headerChildren.push(languageTag, codeCopyBtn, codeWrapBtn);

        if (!disableCollapse) {
          const codeToggleBtn = {
            type: 'element',
            tagName: 'button',
            properties: {
              type: 'button',
              class: 'code-toggle-btn',
              title: '展开代码',
              'aria-label': '展开代码',
              'aria-expanded': 'false',
            },
            children: [createIconNode('toggle')],
          };
          headerChildren.push(codeToggleBtn);
        }

        const headerRight = {
          type: 'element',
          tagName: 'div',
          properties: {
            class: 'header-right flex',
            style: 'color: #6f7177',
          },
          children: headerChildren,
        };

        const codeContentWrapper = {
          type: 'element',
          tagName: 'div',
          properties: {
            class: defaultWrapEnabled
              ? 'code-content-wrapper code-wrap-enabled'
              : 'code-content-wrapper',
          },
          children: [...oldChildren],
        };

        const wrapperDiv = {
          type: 'element',
          tagName: 'div',
          properties: {
            class: 'code-block-wrapper relative',
          },
          children: [headerRight, codeContentWrapper],
        };
        node.children = [wrapperDiv];
      }
      if (markInlineCode && node.type === 'element' && node.tagName === 'code') {
        node.properties = node.properties || {};
        if (!node.properties.className?.includes('hljs')) {
          node.properties.className = ['code-inline', ...(node.properties.className || [])];
        }
      }
    });
  };
}

const onKeyDownLegacyControl = (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ') {
    return;
  }
  e.preventDefault();
  (e.currentTarget as HTMLElement | null)?.click();
};

const onClickToggleCode = (e: Event) => {
  const toggleBtn = (e.target as HTMLElement | null)?.closest(
    '.code-toggle-btn',
  ) as HTMLElement | null;
  const codeBlockWrapper = toggleBtn?.closest('.code-block-wrapper');
  const codeContentWrapper = codeBlockWrapper?.querySelector(
    '.code-content-wrapper',
  ) as HTMLElement | null;

  if (!toggleBtn || !codeContentWrapper) return;

  const isCollapsed = codeContentWrapper.classList.contains('code-collapsed');
  const nextCollapsed = !isCollapsed;

  codeContentWrapper.classList.toggle('code-collapsed', nextCollapsed);
  if (!nextCollapsed) {
    codeContentWrapper.style.removeProperty('max-height');
  }
  setToggleButtonState(toggleBtn, nextCollapsed);
};

const onClickToggleWrap = (e: Event) => {
  const wrapBtn = (e.target as HTMLElement | null)?.closest('.code-wrap-btn') as HTMLElement | null;
  const codeBlockWrapper = wrapBtn?.closest('.code-block-wrapper');
  const codeContentWrapper = codeBlockWrapper?.querySelector(
    '.code-content-wrapper',
  ) as HTMLElement | null;

  if (!wrapBtn || !codeContentWrapper) return;

  const nextWrapped = !codeContentWrapper.classList.contains('code-wrap-enabled');
  codeContentWrapper.classList.toggle('code-wrap-enabled', nextWrapped);
  setWrapButtonState(wrapBtn, nextWrapped);
};

export function shouldCollapseCode(codeElement: Element, maxLines: number = 15): boolean {
  const codeText = codeElement.textContent || '';
  const lines = codeText.trim().split('\n');
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
  return lines.length > maxLines || nonEmptyLines.length > Math.max(maxLines - 3, 5);
}

const initializedCodeBlocks = new WeakMap<Element, number>();
const boundCopyHandlers = new WeakMap<HTMLElement, EventListener>();

export function enhanceCodeBlocks(
  markdownBody: HTMLElement,
  maxLines: number = 15,
  options?: EnhanceCodeBlocksOptions,
): () => void {
  const disableCollapse = Boolean(options?.disableCollapse);
  const cleanups: Array<() => void> = [];

  markdownBody.querySelectorAll('.code-block-wrapper').forEach((codeBlock) => {
    const copyBtn = codeBlock.querySelector('.code-copy-btn') as HTMLElement | null;
    const wrapBtn = codeBlock.querySelector('.code-wrap-btn') as HTMLElement | null;
    const toggleBtn = codeBlock.querySelector('.code-toggle-btn') as HTMLElement | null;
    const codeContentWrapper = codeBlock.querySelector(
      '.code-content-wrapper',
    ) as HTMLElement | null;
    const codeElement = codeBlock.querySelector('code');

    // Bind keydown only for cached legacy non-button controls so native <button> never double-fires.
    const bindLegacyKeydown = (el: HTMLElement | null) => {
      if (!el || el.tagName === 'BUTTON') {
        return;
      }
      el.removeEventListener('keydown', onKeyDownLegacyControl);
      el.addEventListener('keydown', onKeyDownLegacyControl);
    };

    const previousCopyHandler = copyBtn ? boundCopyHandlers.get(copyBtn) : undefined;
    if (copyBtn && previousCopyHandler) {
      copyBtn.removeEventListener('click', previousCopyHandler);
      boundCopyHandlers.delete(copyBtn);
    }

    const onClickCopyCode: EventListener = (e: Event) => {
      const targetBtn = (e.target as HTMLElement | null)?.closest(
        '.code-copy-btn',
      ) as HTMLElement | null;
      const codeEl = targetBtn
        ?.closest('.code-block-wrapper')
        ?.querySelector('code') as HTMLElement | null;
      const code = codeEl?.innerText || codeEl?.textContent;

      if (!code) return;

      options?.copyText?.(code);
      options?.onCopySuccess?.(code);
    };

    wrapBtn?.removeEventListener('click', onClickToggleWrap);
    toggleBtn?.removeEventListener('click', onClickToggleCode);
    copyBtn?.removeEventListener('keydown', onKeyDownLegacyControl);
    wrapBtn?.removeEventListener('keydown', onKeyDownLegacyControl);
    toggleBtn?.removeEventListener('keydown', onKeyDownLegacyControl);

    if (copyBtn) {
      copyBtn.addEventListener('click', onClickCopyCode);
      boundCopyHandlers.set(copyBtn, onClickCopyCode);
    }
    wrapBtn?.addEventListener('click', onClickToggleWrap);
    bindLegacyKeydown(copyBtn);
    bindLegacyKeydown(wrapBtn);

    cleanups.push(() => {
      if (copyBtn) {
        copyBtn.removeEventListener('click', onClickCopyCode);
        if (boundCopyHandlers.get(copyBtn) === onClickCopyCode) {
          boundCopyHandlers.delete(copyBtn);
        }
      }
      wrapBtn?.removeEventListener('click', onClickToggleWrap);
      toggleBtn?.removeEventListener('click', onClickToggleCode);
      copyBtn?.removeEventListener('keydown', onKeyDownLegacyControl);
      wrapBtn?.removeEventListener('keydown', onKeyDownLegacyControl);
      toggleBtn?.removeEventListener('keydown', onKeyDownLegacyControl);
    });

    if (wrapBtn) {
      setWrapButtonState(
        wrapBtn,
        codeContentWrapper?.classList.contains('code-wrap-enabled') ?? false,
      );
    }

    if (disableCollapse) {
      initializedCodeBlocks.set(codeBlock, maxLines);
      return;
    }

    if (codeElement && shouldCollapseCode(codeElement, maxLines)) {
      if (initializedCodeBlocks.get(codeBlock) !== maxLines) {
        codeContentWrapper?.classList.add('code-collapsed');
      }
      if (toggleBtn) {
        setToggleButtonState(
          toggleBtn,
          codeContentWrapper?.classList.contains('code-collapsed') ?? false,
        );
        toggleBtn.hidden = false;
        toggleBtn.style.display = 'inline-flex';
        toggleBtn.addEventListener('click', onClickToggleCode);
        bindLegacyKeydown(toggleBtn);
      }

      if (codeContentWrapper) {
        const lineHeight = 1.4;
        const padding = 1;
        const maxHeight = `${maxLines * lineHeight + padding}em`;
        codeContentWrapper.style.setProperty('--code-max-height', maxHeight);
      }
    } else if (toggleBtn) {
      codeContentWrapper?.classList.remove('code-collapsed');
      setToggleButtonState(toggleBtn, false);
      toggleBtn.hidden = true;
      toggleBtn.style.display = 'none';
    }
    initializedCodeBlocks.set(codeBlock, maxLines);
  });

  return () => cleanups.forEach((cleanup) => cleanup());
}

export function createCodeBlockPlugin(options?: CodeBlockOptions): MarkdownBytemdPlugin {
  const maxLines = options?.maxLines ?? 15;
  const disableCollapse = Boolean(options?.disableCollapse);

  return {
    remark: (processor) => processor.use(createCodeBlockMetaRemarkPlugin() as any),
    rehype: (processor) =>
      processor.use(
        createCodeBlockRehypePlugin({
          disableCollapse,
          defaultWrapEnabled: options?.defaultWrapEnabled,
          markInlineCode: options?.markInlineCode,
        }) as any,
      ),
    viewerEffect: ({ markdownBody }) =>
      enhanceCodeBlocks(markdownBody, maxLines, {
        disableCollapse,
        copyText: options?.copyText,
        onCopySuccess: options?.onCopySuccess,
      }),
  };
}
