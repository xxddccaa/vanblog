import { BytemdPlugin } from "bytemd";
import type { Root } from "hast";
import { visit } from "unist-util-visit";


const headings = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6'
]

const onClickHeading = (e: Event) => {
  const target = e.currentTarget as HTMLElement | null;
  const id = target?.getAttribute('id') || target?.getAttribute('data-id');
  if (id) {
    window.location.hash = `#${id}`;
  }
}

const hasElementClass = (node: any, targetClass: string): boolean => {
  const raw = node?.properties?.className ?? node?.properties?.class;
  if (Array.isArray(raw)) {
    return raw.includes(targetClass);
  }
  if (typeof raw === 'string') {
    return raw.split(/\s+/).includes(targetClass);
  }
  return false;
};

const findKatexTexAnnotation = (node: any): string | null => {
  if (!node || node.type !== 'element') {
    return null;
  }
  if (
    node.tagName === 'annotation' &&
    node.properties?.encoding === 'application/x-tex' &&
    Array.isArray(node.children)
  ) {
    return node.children
      .map((child: any) => (child?.type === 'text' ? String(child.value || '') : ''))
      .join('');
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const tex = findKatexTexAnnotation(child);
      if (tex !== null) {
        return tex;
      }
    }
  }
  return null;
};

export const extractHeadingText = (node: any): string => {
  if (!node) {
    return '';
  }
  if (node.type === 'text') {
    return String(node.value || '');
  }
  if (node.type === 'element') {
    // Prefer the canonical TeX annotation so headings keep concise formula text instead of duplicated MathML + visual HTML glyphs.
    if (hasElementClass(node, 'katex')) {
      const tex = findKatexTexAnnotation(node);
      if (tex !== null) {
        return tex;
      }
    }
    if (
      hasElementClass(node, 'katex-html') ||
      node.properties?.ariaHidden === 'true' ||
      node.properties?.['aria-hidden'] === 'true'
    ) {
      return '';
    }
  }
  if (Array.isArray(node.children) && node.children.length > 0) {
    return node.children.map(extractHeadingText).join('');
  }
  return '';
};

export const normalizeHeadingTitle = (title: string): string =>
  String(title || '')
    .replace(/\s+/g, ' ')
    .trim();

const headingPlugin = ({ summary }: { summary: boolean }) => (tree: Root) => {
  const usedIds = new Set<string>();
  visit(tree, (node) => {
    if (node.type === "element" && headings.includes(node.tagName)) {
      if (summary) {
        node.tagName = headings[Math.min(headings.indexOf(node.tagName) + 2, headings.length - 1)];
        return;
      }
      const title = normalizeHeadingTitle(extractHeadingText(node));

      if (title) {
        let uniqueId = title;
        let suffix = 2;
        while (usedIds.has(uniqueId)) {
          uniqueId = `${title}-${suffix}`;
          suffix += 1;
        }
        usedIds.add(uniqueId);
        node.properties = node.properties ?? {};
        node.properties['data-id'] = title;
        node.properties['id'] = uniqueId;
        node.properties['class'] = 'markdown-heading cursor-pointer';
      }
    }
  });
}

export const bindHeadingAnchors = (markdownBody: HTMLElement) => {
  const headings = markdownBody.querySelectorAll('.markdown-heading');
  headings.forEach((heading) => {
    heading.removeEventListener('click', onClickHeading);
    heading.addEventListener('click', onClickHeading);
  });
};

export function Heading(summary = false): BytemdPlugin {
  return {
    rehype: (processor) => processor.use(headingPlugin, { summary }),
    viewerEffect: ({markdownBody}) => {
      bindHeadingAnchors(markdownBody);
    }
  };
}
