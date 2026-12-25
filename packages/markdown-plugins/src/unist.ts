export type UnistVisitor = (
  node: any,
  index: number | undefined,
  parent: any,
) => number | void;

/**
 * Depth-first preorder traversal matching unist-util-visit index return semantics
 * when a visitor splices siblings on `parent.children`.
 */
export function visitTree(
  tree: any,
  typeOrVisitor: string | UnistVisitor,
  maybeVisitor?: UnistVisitor,
): void {
  const targetType = typeof typeOrVisitor === 'string' ? typeOrVisitor : null;
  const visitor = typeof typeOrVisitor === 'function' ? typeOrVisitor : maybeVisitor;
  if (!visitor || !tree) {
    return;
  }

  const walk = (node: any, index: number | undefined, parent: any): number | undefined => {
    if (!node || typeof node !== 'object') {
      return undefined;
    }

    if (targetType === null || node.type === targetType) {
      const result = visitor(node, index, parent);
      if (typeof result === 'number') {
        return result;
      }
    }

    if (Array.isArray(node.children)) {
      let i = 0;
      while (i < node.children.length) {
        const nextIndex = walk(node.children[i], i, node);
        i = typeof nextIndex === 'number' ? nextIndex : i + 1;
      }
    }

    return undefined;
  };

  walk(tree, undefined, undefined);
}
