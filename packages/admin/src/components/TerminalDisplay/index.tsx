import convert from 'ansi-to-html';
import DOMPurify from 'dompurify';

const ansiToHtml = new convert({ escapeXML: true });

export function renderTerminalHtml(content: string): string {
  const rawHtml = (content || '')
    .split('\n')
    .map((line) => ansiToHtml.toHtml(line))
    .join('<br/>');

  // Defense-in-depth on top of escapeXML so log output can never inject active markup or handlers.
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: ['span', 'b', 'i', 'u', 'strike', 'br'],
    ALLOWED_ATTR: ['style'],
  });
}

export default function ({ content }: { content: string }) {
  return (
    <code
      dangerouslySetInnerHTML={{
        __html: renderTerminalHtml(content),
      }}
    />
  );
}
