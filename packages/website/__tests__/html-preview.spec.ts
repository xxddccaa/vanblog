import { describe, expect, it } from 'vitest';
import { getOverviewPreview } from '../components/PostCard/getOverviewPreview';
import {
  buildHtmlPreviewPlaceholderText,
  parseHtmlPreviewMeta,
  stripFencedCodeBlocks,
} from '../utils/htmlPreviewMeta';
import { renderHomeArticles, renderMarkdownToHtml } from '../utils/renderMarkdown';
import { buildArticleJsonLd, buildPostMetadata } from '../utils/seoMetadata';

describe('Feature A html-preview metadata, rendering, and overview stripping', () => {
  it('parses optional title and clamps height bounds safely', () => {
    expect(parseHtmlPreviewMeta('title="Sine Wave" height=420')).toEqual({
      title: 'Sine Wave',
      height: 420,
    });
    expect(parseHtmlPreviewMeta('title="Dark Demo" dark="OFF"')).toEqual({
      title: 'Dark Demo',
      dark: 'off',
    });
    expect(parseHtmlPreviewMeta("dark='base'")).toEqual({
      dark: 'base',
    });
    expect(parseHtmlPreviewMeta('dark=invert')).toEqual({
      dark: 'invert',
    });
    expect(parseHtmlPreviewMeta('title="Compare dark=off vs auto" dark=invert')).toEqual({
      title: 'Compare dark=off vs auto',
      dark: 'invert',
    });
    expect(parseHtmlPreviewMeta('title="Fish &amp; Chips" dark=base')).toEqual({
      title: 'Fish & Chips',
      dark: 'base',
    });
    expect(parseHtmlPreviewMeta('title="A &rarr; B &copy; 2026 \\&amp;" dark=base')).toEqual({
      title: 'A → B © 2026 &amp;',
      dark: 'base',
    });
    expect(parseHtmlPreviewMeta('dark=invalid')).toEqual({});
    expect(parseHtmlPreviewMeta("title='Too Small' height=80")).toEqual({
      title: 'Too Small',
      height: 180,
    });
    expect(parseHtmlPreviewMeta('height=5000')).toEqual({
      height: 2400,
    });
    expect(parseHtmlPreviewMeta('title="   " height=-20')).toEqual({});
    expect(parseHtmlPreviewMeta('height=invalid')).toEqual({});
    expect(buildHtmlPreviewPlaceholderText('Demo')).toBe('交互式 HTML 演示：Demo');
    expect(buildHtmlPreviewPlaceholderText()).toBe('交互式 HTML 演示');
  });

  it('preserves html-preview metadata through sanitize while leaving ordinary html code blocks untouched and stripping raw scripts', () => {
    const markdown = [
      'Intro <script>alert(1)</script><iframe src="https://evil.invalid"></iframe>',
      '',
      '```html-preview dark="base" title="Check \\"one dark=off now\\" today"',
      '<div id="app">Hello</div>',
      '```',
      '',
      '```html-preview title="Unclosed" dark="off',
      '<div id="app2">Hello</div>',
      '```',
      '',
      '```html-preview title="Widget Demo" height=500 dark="base"',
      '<div id="app">Hello</div>',
      '<script>console.log("runs only inside sandbox")</script>',
      '```',
      '',
      '```html',
      '<p>Static snippet</p>',
      '```',
    ].join('\n');

    const bomMarkdown =
      '\uFEFF```html-preview dark="base" title="Check \\"one dark=off now\\" today"\n<div>BOM</div>\n```\n\n' +
      '```html-preview title="Fish &amp; Chips" dark="base"\n<div>Ent</div>\n```';
    const bomHtml = renderMarkdownToHtml(bomMarkdown, 15);
    expect(bomHtml).toContain('data-vb-html-title="Check &#x22;one dark=off now&#x22; today"');
    expect(bomHtml).toContain('data-vb-html-dark="base"');
    expect(bomHtml).not.toContain('data-vb-html-dark="off"');
    expect(bomHtml).toContain('data-vb-html-title="Fish &#x26; Chips"');
    expect(bomHtml).not.toContain('&amp;amp;');
    const bomOverview = getOverviewPreview(bomMarkdown);
    expect(bomOverview).toContain('[交互式 HTML 演示：Check "one dark=off now" today]');
    expect(bomOverview).toContain('[交互式 HTML 演示：Fish & Chips]');

    const html = renderMarkdownToHtml(markdown, 15);

    expect(html).toContain('data-vb-html-title="Check &#x22;one dark=off now&#x22; today"');
    expect(html).toContain('data-vb-html-title="Unclosed"');
    expect(html).not.toContain('data-vb-html-dark="off"');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('vb-html-preview-pre');
    expect(html).toContain('language-html-preview');
    expect(html).toContain('data-vb-html-preview="true"');
    expect(html).toContain('data-vb-html-title="Widget Demo"');
    expect(html).toContain('data-vb-html-height="500"');
    expect(html).toContain('data-vb-html-dark="base"');
    expect(html).toContain('code-block-wrapper');
    expect(html).toContain('language-html');
  });

  it('renders static placeholders instead of html-preview source in home summary mode', () => {
    const markdown = [
      'Post intro text.',
      '',
      '```html-preview title="Chart Card"',
      '<div id="secret-source">SecretCardSource</div>',
      '<script>window.__leakCheck = "leaked";</script>',
      '```',
    ].join('\n');

    const [rendered] = renderHomeArticles(
      [
        {
          id: 101,
          title: 'Summary Test',
          content: markdown,
          private: false,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          tags: [],
          category: 'Tech',
          top: 0,
        } as any,
      ],
      10,
    );

    expect(rendered.summaryHtml).toContain('vb-html-preview-summary');
    expect(rendered.summaryHtml).toContain('交互式 HTML 演示：Chart Card');
    expect(rendered.summaryHtml).not.toContain('SecretCardSource');
    expect(rendered.summaryHtml).not.toContain('__leakCheck');
    expect(rendered.content).not.toContain('SecretCardSource');
    expect(rendered.content).not.toContain('__leakCheck');
  });

  it('strips html-preview source from overview card previews', () => {
    const preview = getOverviewPreview(
      [
        'Article summary prefix.',
        '',
        '```html-preview title="Interactive Plot"',
        '<div>DoNotLeakDom</div>',
        '<script>const doNotLeakScript = 42;</script>',
        '```',
        '',
        'Conclusion text.',
      ].join('\n'),
    );

    expect(preview).toContain('Article summary prefix.');
    expect(preview).toContain('[交互式 HTML 演示：Interactive Plot]');
    expect(preview).toContain('Conclusion text.');
    expect(preview).not.toContain('DoNotLeakDom');
    expect(preview).not.toContain('doNotLeakScript');
  });
});

describe('Feature B single-file HTML post safeguards', () => {
  const publicMeta = {
    meta: {
      siteInfo: {
        baseUrl: 'https://blog.example.com',
        siteName: 'VanBlog',
        siteDesc: 'Personal notes',
        siteLogo: 'https://blog.example.com/logo.png',
        author: 'Alice',
      },
    },
  } as any;

  it('replaces public contentFormat=html body in renderHomeArticles without leaking raw HTML or scripts', () => {
    const [noSummaryRendered, withSummaryRendered] = renderHomeArticles([
      {
        id: 201,
        title: 'Solar System Toy',
        pathname: 'solar-toy',
        contentFormat: 'html',
        content:
          '<!doctype html><html><body><div>SecretFullHtmlDom</div><script>window.__fullHtmlLeak = 1;</script></body></html>',
        private: false,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
        tags: ['Canvas'],
        category: 'Interactive',
        top: 0,
      } as any,
      {
        id: 202,
        title: 'Custom Summary Toy',
        pathname: 'custom-summary-toy',
        contentFormat: 'html',
        summary: 'Interactive solar simulation summary',
        content:
          '<!doctype html><html><body><div>SecretFullHtmlDom2</div></body></html>',
        private: false,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
        tags: ['Canvas'],
        category: 'Interactive',
        top: 0,
      } as any,
    ]);

    expect(noSummaryRendered.summaryHtml).toBe('');
    expect(noSummaryRendered.content).toBe('');
    expect(noSummaryRendered.summaryHtml).not.toContain('单页交互 HTML 作品，点击查看体验');
    expect(noSummaryRendered.summaryHtml).not.toContain('SecretFullHtmlDom');
    expect(noSummaryRendered.content).not.toContain('__fullHtmlLeak');

    expect(withSummaryRendered.summaryHtml).toContain('HTML 作品');
    expect(withSummaryRendered.summaryHtml).toContain('Interactive solar simulation summary');
    expect(withSummaryRendered.summaryHtml).not.toContain('SecretFullHtmlDom2');
  });

  it('sanitizes buildPostMetadata and buildArticleJsonLd for public and private contentFormat=html posts', () => {
    const htmlArticle = {
      id: 202,
      title: 'Fluid Physics Page',
      pathname: 'fluid-physics',
      contentFormat: 'html',
      content:
        '<!doctype html><img src="https://untrusted.example/cover.png" /><script>const secretToken = "xyz";</script>',
      private: false,
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-11T00:00:00.000Z',
      tags: ['Physics'],
      category: 'Demos',
    } as any;

    const meta = buildPostMetadata(publicMeta, htmlArticle);
    expect(meta.description).toBe('Fluid Physics Page - 单页交互 HTML 作品');
    expect(JSON.stringify(meta)).not.toContain('secretToken');
    expect(JSON.stringify(meta)).not.toContain('untrusted.example');

    const jsonLd = buildArticleJsonLd(publicMeta, htmlArticle);
    expect(jsonLd?.description).toBe('Fluid Physics Page - 单页交互 HTML 作品');
    expect(JSON.stringify(jsonLd)).not.toContain('secretToken');
    expect(JSON.stringify(jsonLd)).not.toContain('untrusted.example');

    const privateMeta = buildPostMetadata(publicMeta, { ...htmlArticle, private: true });
    expect(privateMeta.description).toBe('Personal notes');
    expect(buildArticleJsonLd(publicMeta, { ...htmlArticle, private: true })).toBeNull();
  });

  it('strips blockquote-nested and list-nested html-preview fences identically to Remark AST', () => {
    const markdown = [
      'Opening prose.',
      '',
      '> Quoted explanation',
      '> > ```html-preview title="Quoted Demo"',
      '> > <div id="q-dom">QuotedLeakDom</div>',
      '> > <script>window.__quotedLeak = 1;</script>',
      '> > ```',
      '',
      '- Bullet item',
      '  ~~~html-preview title="List Demo"',
      '  <script>window.__listLeak = 2;</script>',
      '  ~~~',
      '',
      '> ```html',
      '> <div id="keep-ordinary">QuotedOrdinaryCode</div>',
      '> ```',
    ].join('\n');

    const strippedPreviewOnly = stripFencedCodeBlocks(markdown, { onlyHtmlPreview: true });
    expect(strippedPreviewOnly).toContain('[交互式 HTML 演示：Quoted Demo]');
    expect(strippedPreviewOnly).toContain('[交互式 HTML 演示：List Demo]');
    expect(strippedPreviewOnly).toContain('QuotedOrdinaryCode');
    expect(strippedPreviewOnly).not.toContain('QuotedLeakDom');
    expect(strippedPreviewOnly).not.toContain('__quotedLeak');
    expect(strippedPreviewOnly).not.toContain('__listLeak');

    const [rendered] = renderHomeArticles(
      [
        {
          id: 205,
          title: 'Nested Html Preview Post',
          content: markdown,
          private: false,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
          tags: [],
          category: 'Tech',
          top: 0,
        } as any,
      ],
      10,
    );

    expect(rendered.content).not.toContain('__quotedLeak');
    expect(rendered.content).not.toContain('__listLeak');
    expect(rendered.summaryHtml).not.toContain('__quotedLeak');
    expect(rendered.summaryHtml).not.toContain('__listLeak');

    const overview = getOverviewPreview(markdown);
    expect(overview).toContain('[交互式 HTML 演示：Quoted Demo]');
    expect(overview).not.toContain('__quotedLeak');
    expect(overview).not.toContain('__listLeak');
    expect(overview).not.toContain('QuotedOrdinaryCode');
  });

  it('normalizes standalone CR line endings and rejects raw HTML nodes pretending to be html-preview without relaxing sanitize.ts', async () => {
    const crMarkdown = [
      'Visible CR intro.',
      '',
      '```html-preview title="CR Title"',
      '<script>const crOnlyLeak = "hidden";</script>',
      '```',
    ].join('\r');
    const stripped = stripFencedCodeBlocks(crMarkdown, { onlyHtmlPreview: true });
    expect(stripped).toContain('Visible CR intro.');
    expect(stripped).toContain('[交互式 HTML 演示：CR Title]');
    expect(stripped).not.toContain('crOnlyLeak');

    // Without relaxing sanitize.ts, raw pre/code elements carrying language-html-preview
    // or data-vb-html-* attributes never turn into interactive preview cards.
    const { configureMarkdownSanitizeSchema } = await import('../components/Markdown/sanitize');
    const schema = configureMarkdownSanitizeSchema({
      tagNames: ['pre', 'code'],
      protocols: { src: [] },
      attributes: { '*': [] },
    });
    expect(schema.attributes.code).toBeUndefined();

    const forgedMarkdown = [
      '<pre><code class="language-html-preview" data-vb-html-preview="true" data-vb-html-title="Forged">',
      '&lt;script&gt;forged()&lt;/script&gt;',
      '</code></pre>',
      '',
      '```html-preview title="Real AST Fence"',
      '<div>RealWidget</div>',
      '```',
    ].join('\n');

    const rendered = renderMarkdownToHtml(forgedMarkdown);
    expect(rendered).not.toContain('data-vb-html-title="Forged"');
    const previewMatches = rendered.match(/data-vb-html-preview="true"/g) || [];
    expect(previewMatches).toHaveLength(1);
    expect(rendered).toContain('data-vb-html-title="Real AST Fence"');
  });

  it('uses escaped manual summary on public HTML work home cards without interpreting HTML tags', () => {
    const [rendered] = renderHomeArticles([
      {
        id: 299,
        title: 'XSS Guarded Work',
        contentFormat: 'html',
        summary: '<script>alert(1)</script> & clean preview',
        content: '<div>ignored body</div>',
        private: false,
        createdAt: '2026-12-12T00:00:00.000Z',
        updatedAt: '2026-12-12T00:00:00.000Z',
        tags: [],
        category: 'Interactive',
        top: 0,
      } as any,
    ]);

    expect(rendered.summaryHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; clean preview');
    expect(rendered.summaryHtml).not.toContain('<script>alert(1)</script>');
    expect(rendered.content).toBe('<script>alert(1)</script> & clean preview');
  });
});
