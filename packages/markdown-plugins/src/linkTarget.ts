import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';

export function rehypeLinkTarget() {
  return (tree: any) => {
    visitTree(tree, (node: any) => {
      if (node.type === 'element' && node.tagName === 'a') {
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
