import { describe, expect, it } from 'vitest';
import { getOverviewPreview } from '../components/PostCard/getOverviewPreview';
import { buildHtmlPreviewPlaceholderText, parseHtmlPreviewMeta } from '../utils/htmlPreviewMeta';
import { renderHomeArticles, renderMarkdownToHtml } from '../utils/renderMarkdown';

describe('Feature A html-preview metadata, rendering, and overview stripping', () => {
  it('parses optional title and clamps height bounds safely', () => {
    expect(parseHtmlPreviewMeta('title="Sine Wave" height=420')).toEqual({
      title: 'Sine Wave',
      height: 420,
    });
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
      '```html-preview title="Widget Demo" height=500',
      '<div id="app">Hello</div>',
      '<script>console.log("runs only inside sandbox")</script>',
      '```',
      '',
      '```html',
      '<p>Static snippet</p>',
      '```',
    ].join('\n');

    const html = renderMarkdownToHtml(markdown, 15);

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('vb-html-preview-pre');
    expect(html).toContain('language-html-preview');
    expect(html).toContain('data-vb-html-preview="true"');
    expect(html).toContain('data-vb-html-title="Widget Demo"');
    expect(html).toContain('data-vb-html-height="500"');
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
