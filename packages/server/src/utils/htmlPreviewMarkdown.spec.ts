import {
  extractSearchableMarkdownContent,
  parseHtmlPreviewFenceInfo,
  stripFencedBlocksWithMarkdownIt,
} from './htmlPreviewMarkdown';

describe('htmlPreviewMarkdown AST sanitization', () => {
  it('parses html-preview info strings and ignores non-preview languages', () => {
    expect(parseHtmlPreviewFenceInfo('html-preview title="Wave Lab" height=400')).toEqual({
      isHtmlPreview: true,
      title: 'Wave Lab',
    });
    expect(parseHtmlPreviewFenceInfo("HTML-PREVIEW title='Canvas\\'s Demo'")).toEqual({
      isHtmlPreview: true,
      title: "Canvas's Demo",
    });
    expect(parseHtmlPreviewFenceInfo('html title="NotPreview"')).toEqual({
      isHtmlPreview: false,
      title: '',
    });
  });

  it('strips backtick, tilde, blockquote, and list-nested html-preview blocks while preserving ordinary fences', () => {
    const markdown = [
      'Intro paragraph.',
      '',
      '> Quoted explanation:',
      '> > ```html-preview title="Quoted Widget"',
      '> > # FakeHeadingShouldNotSplit',
      '> > <script>const quotedSecret = "leak";</script>',
      '> > ```',
      '',
      '- List item',
      '  ~~~html-preview title="Nested Tilde"',
      '  <div>listSecretNode</div>',
      '  ~~~',
      '',
      '```html',
      '<div id="keep-ordinary-snippet">OrdinarySnippetToken</div>',
      '```',
    ].join('\n');

    const strippedPreviewOnly = stripFencedBlocksWithMarkdownIt(markdown, {
      onlyHtmlPreview: true,
      keepPreviewTitle: true,
    });
    expect(strippedPreviewOnly).toContain('Intro paragraph.');
    expect(strippedPreviewOnly).toContain('Quoted Widget');
    expect(strippedPreviewOnly).toContain('Nested Tilde');
    expect(strippedPreviewOnly).toContain('OrdinarySnippetToken');
    expect(strippedPreviewOnly).not.toContain('quotedSecret');
    expect(strippedPreviewOnly).not.toContain('listSecretNode');
    expect(strippedPreviewOnly).not.toContain('FakeHeadingShouldNotSplit');

    const strippedAllFences = stripFencedBlocksWithMarkdownIt(markdown, {
      onlyHtmlPreview: false,
      keepPreviewTitle: false,
    });
    expect(strippedAllFences).toContain('Intro paragraph.');
    expect(strippedAllFences).not.toContain('quotedSecret');
    expect(strippedAllFences).not.toContain('listSecretNode');
    expect(strippedAllFences).not.toContain('OrdinarySnippetToken');
  });

  it('returns empty searchable content for html format and sanitizes markdown html-preview blocks', () => {
    expect(
      extractSearchableMarkdownContent('<div>full html body</div>', 'html'),
    ).toBe('');

    const extracted = extractSearchableMarkdownContent(
      '> ```html-preview title="Interactive Plot"\n> <script>window.__x="leak";</script>\n> ```\n\nVisible prose.',
      'markdown',
    );
    expect(extracted).toContain('Interactive Plot');
    expect(extracted).toContain('Visible prose.');
    expect(extracted).not.toContain('__x');
    expect(extracted).not.toContain('<script>');
  });

  it('normalizes LF, CRLF, and standalone CR line endings consistently before line mapping', () => {
    const lf = ['Intro line', '', '```html-preview title="CR Demo"', '<script>const crLeak = 1;</script>', '```', '', 'Tail line'].join('\n');
    const crlf = lf.replace(/\n/g, '\r\n');
    const crOnly = lf.replace(/\n/g, '\r');

    for (const input of [lf, crlf, crOnly]) {
      const stripped = stripFencedBlocksWithMarkdownIt(input, {
        onlyHtmlPreview: true,
        keepPreviewTitle: true,
      });
      expect(stripped).toContain('Intro line');
      expect(stripped).toContain('CR Demo');
      expect(stripped).toContain('Tail line');
      expect(stripped).not.toContain('crLeak');
      expect(stripped).not.toContain('<script>');
    }
  });
});
