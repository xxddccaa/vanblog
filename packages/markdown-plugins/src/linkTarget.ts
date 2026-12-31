import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';

function isExternalHttpUrl(href: unknown): boolean {
  if (typeof href !== 'string') {
    return false;
  }
  const trimmed = href.trim();
  return /^https?:\/\//i.test(trimmed);
}

export function rehypeLinkTarget() {
  return (tree: any) => {
    visitTree(tree, (node: any) => {
      if (node.type === 'element' && node.tagName === 'a') {
        const href = node.properties?.href;
        if (!isExternalHttpUrl(href)) {
          return;
        }
        node.properties = node.properties || {};
        node.properties.target = '_blank';
        node.properties.rel = 'noopener noreferrer';
      }
    });
  };
}

export function LinkTarget(): MarkdownBytemdPlugin {
  return {
    rehype: (processor) => processor.use(rehypeLinkTarget as any),
  };
}
