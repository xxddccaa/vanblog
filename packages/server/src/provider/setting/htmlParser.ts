import { ElementType, parseDocument } from 'htmlparser2';

interface HtmlElementNode {
  type: string;
  name: string;
  attribs: Record<string, string>;
  children?: unknown[];
  next?: { type?: string; data?: string } | null;
}

const isElementNode = (node: unknown): node is HtmlElementNode => {
  if (!node || typeof node !== 'object') return false;
  const type = (node as { type?: string }).type;
  return (
    type === ElementType.Tag ||
    type === ElementType.Script ||
    type === ElementType.Style
  );
};

export const parseHtmlToHeadTagArr = (html: string) => {
  // Parse directly with htmlparser2 instead of cheerio because cheerio's
  // selector stack (cheerio-select/css-select) breaks under patched domutils@4.
  const doc = parseDocument(`<div>${html || ''}</div>`);
  const wrapper = (doc.children as unknown[]).find(isElementNode);
  const tags = wrapper?.children?.filter(isElementNode) ?? [];
  const result = [];
  for (const t of tags) {
    const nextNode = t.next;
    let content = nextNode?.type === ElementType.Text ? nextNode.data || undefined : undefined;
    if (content) {
      content = content.trim();
      content = content.replace(/\n/g, '');
      if (content == '') content = undefined;
    }

    const item = {
      name: t.name,
      props: t.attribs,
      content: content,
    };
    result.push(item);
  }
  return result;
};
