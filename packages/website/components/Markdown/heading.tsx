import { BytemdPlugin } from "bytemd";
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
  const id = target?.getAttribute('data-id');
  if (id) {
    window.location.hash = `#${id}`;
  }
}

export const extractHeadingText = (node: any): string => {
  if (!node) {
    return '';
  }
  if (node.type === 'text') {
    return String(node.value || '');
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

const headingPlugin = () => (tree) => {
  visit(tree, (node) => {
    if (node.type === "element" && headings.includes(node.tagName)) {
      const title = normalizeHeadingTitle(extractHeadingText(node));

      if (title) {
        node.properties['data-id'] = title;
        node.properties['id'] = title;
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

export function Heading(): BytemdPlugin {
  return {
    rehype: (processor) => processor.use(headingPlugin),
    viewerEffect: ({markdownBody}) => {
      bindHeadingAnchors(markdownBody);
    }
  };
}
