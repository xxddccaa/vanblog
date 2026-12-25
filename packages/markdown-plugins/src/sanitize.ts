import DOMPurify from 'dompurify';

const DIAGRAM_SVG_SANITIZE_OPTIONS = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'style'],
  FORBID_ATTR: ['style'],
};

export function configureMarkdownSanitizeSchema(schema: any) {
  return {
    ...schema,
    tagNames: Array.from(new Set([...(schema.tagNames || []), 'center'])),
    protocols: {
      ...schema.protocols,
      src: Array.from(new Set([...(schema.protocols?.src || []), 'data'])),
    },
    attributes: {
      ...schema.attributes,
      '*': Array.from(new Set([...(schema.attributes?.['*'] || []), 'className'])),
    },
  };
}

export function sanitizeDiagramSvg(svg: string): string {
  // Support environments where window is attached after module evaluation (for example Node DOM tests).
  if (typeof DOMPurify.sanitize === 'function') {
    return DOMPurify.sanitize(svg, DIAGRAM_SVG_SANITIZE_OPTIONS);
  }
  if (typeof DOMPurify === 'function' && typeof globalThis.window !== 'undefined') {
    const purifier = (DOMPurify as unknown as (win: Window) => typeof DOMPurify)(globalThis.window);
    return purifier.sanitize(svg, DIAGRAM_SVG_SANITIZE_OPTIONS);
  }
  throw new Error('DOMPurify requires a DOM window to sanitize diagram SVG.');
}
