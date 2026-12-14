import { buildArticleMarkdownPreview, buildArticlePreview } from './articlePreview';

describe('buildArticlePreview (纯文本，供搜索索引使用)', () => {
  it('剥离 Markdown，输出纯文本', () => {
    const preview = buildArticlePreview(
      '# 标题\n\n这是 **粗体** 和 [链接](https://a.com) 与 `code`。',
    );
    expect(preview).toBe('标题 这是 粗体 和 链接 与 code。');
    expect(preview).not.toContain('**');
    expect(preview).not.toContain('[');
    expect(preview).not.toContain('`');
  });

  it('超长时截断并补省略号', () => {
    const preview = buildArticlePreview('一'.repeat(500));
    expect(preview.endsWith('...')).toBe(true);
    expect(preview.length).toBeLessThanOrEqual(223);
  });
});

describe('buildArticleMarkdownPreview (保留 Markdown，供首页卡片渲染)', () => {
  it('短文原样保留粗体/链接/图片语法', () => {
    const content = '这是 **粗体**、[链接](https://a.com) 和 ![图](https://a.com/x.png)。';
    const preview = buildArticleMarkdownPreview(content);
    expect(preview).toContain('**粗体**');
    expect(preview).toContain('[链接](https://a.com)');
    expect(preview).toContain('![图](https://a.com/x.png)');
  });

  it('遇到 <!-- more --> 只取其之前，且不加省略号', () => {
    const content = '开头 **一段**。\n\n<!-- more -->\n\n后面还有很多内容……';
    const preview = buildArticleMarkdownPreview(content);
    expect(preview).toBe('开头 **一段**。');
    expect(preview).not.toContain('后面还有很多内容');
    expect(preview.endsWith('...')).toBe(false);
  });

  it('截断时不切断代码围栏，且末尾补省略号', () => {
    const content = [
      'a',
      '```js',
      'const a = 1;',
      'const b = 2;',
      'const c = 3;',
      '```',
      '围栏后的正文。',
    ].join('\n');
    const preview = buildArticleMarkdownPreview(content, 10);
    // 代码围栏必须成对闭合
    const fenceCount = (preview.match(/```/g) || []).length;
    expect(fenceCount % 2).toBe(0);
    expect(fenceCount).toBeGreaterThanOrEqual(2);
    expect(preview).toContain('const a = 1;');
    expect(preview).not.toContain('围栏后的正文。');
    expect(preview.endsWith('...')).toBe(true);
  });

  it('源码本身围栏未闭合时，结果也会补齐闭合', () => {
    const content = '```js\ncode line\nmore';
    const preview = buildArticleMarkdownPreview(content, 1);
    const fenceCount = (preview.match(/```/g) || []).length;
    expect(fenceCount % 2).toBe(0);
    expect(preview.trimEnd().endsWith('```')).toBe(true);
  });

  it('普通长文按行边界截断且不切断行内构造', () => {
    const line = '这一行里有 [某链接](https://example.com/very/long/path) 结束。';
    const content = Array.from({ length: 10 }, () => line).join('\n');
    const preview = buildArticleMarkdownPreview(content, 30);
    // 保留的每个链接都应完整（成对的 ]( 与 ) ）
    const openParens = (preview.match(/\]\(/g) || []).length;
    const links = (preview.match(/\[某链接\]\(https:\/\/example\.com\/very\/long\/path\)/g) || [])
      .length;
    expect(links).toBe(openParens);
    expect(preview.endsWith('...')).toBe(true);
  });

  it('移除顶层列表共同的少量前导空格并保留嵌套层级', () => {
    const content = [
      '  - 核心对象：Pod、Deployment、Service',
      '  - 调度与资源：亲和性、污点/容忍度',
      '    - 嵌套说明',
      '  - 网络：CNI、Service、网络策略',
    ].join('\n');

    expect(buildArticleMarkdownPreview(content)).toBe(
      [
        '- 核心对象：Pod、Deployment、Service',
        '- 调度与资源：亲和性、污点/容忍度',
        '  - 嵌套说明',
        '- 网络：CNI、Service、网络策略',
      ].join('\n'),
    );
  });

  it('不修改代码围栏、缩进代码和引用块中的列表文本', () => {
    const content = [
      '```md',
      '  - 围栏中的示例',
      '```',
      '',
      '    - 缩进代码',
      '',
      '>  - 引用中的列表',
    ].join('\n');

    expect(buildArticleMarkdownPreview(content)).toBe(content);
  });

  it('在 more 标记之前也规范化顶层列表缩进', () => {
    const content = ['   1. 第一项', '   2. 第二项', '', '<!-- more -->', '', '后续正文'].join(
      '\n',
    );

    expect(buildArticleMarkdownPreview(content)).toBe('1. 第一项\n2. 第二项');
  });

  it('strips html-preview fences while preserving standard html code fences', () => {
    const longBody = 'a\n'.repeat(20);
    const content = [
      'Intro paragraph.',
      '',
      '````html-preview title="Interactive Chart"',
      '```html',
      '<div id="nested">secret-html-preview-payload</div>',
      '```',
      '<script>console.log("nested-preview-secret");</script>',
      '````',
      '',
      '> ~~~html-preview title="Quoted Widget"',
      '> <p>blockquote-preview-secret</p>',
      '> ~~~',
      '',
      '```html',
      '<p>ordinary-code-snippet</p>',
      '```',
      '',
      longBody,
    ].join('\n');

    const preview = buildArticleMarkdownPreview(content, 160);
    expect(preview).toContain('Intro paragraph.');
    expect(preview).toContain('Interactive Chart');
    expect(preview).toContain('Quoted Widget');
    expect(preview).toContain('```html\n<p>ordinary-code-snippet</p>\n```');
    expect(preview).not.toContain('secret-html-preview-payload');
    expect(preview).not.toContain('nested-preview-secret');
    expect(preview).not.toContain('blockquote-preview-secret');
    expect(preview).not.toContain('html-preview');

    const truncatedBeforeFenceEnd = [
      'Short lead',
      '',
      '```html-preview title="Oversized Widget"',
      `<script>${'x'.repeat(400)}</script>`,
      '```',
      'Trailing paragraph after widget.',
    ].join('\n');
    const clipped = buildArticleMarkdownPreview(truncatedBeforeFenceEnd, 80);
    expect(clipped).toContain('Short lead');
    expect(clipped).toContain('Oversized Widget');
    expect(clipped).not.toContain('x'.repeat(20));
    expect(clipped).not.toContain('```');
  });
});
