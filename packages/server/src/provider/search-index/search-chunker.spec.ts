import {
  buildChunkSnippet,
  buildSearchChunksForSource,
  extractMindMapText,
  splitMarkdownSections,
} from './search-chunker';

describe('search-chunker', () => {
  it('splits sections on real headings while ignoring # lines inside fenced code blocks', () => {
    const markdown = [
      '---',
      'title: Ignored Frontmatter',
      '---',
      'Intro paragraph before heading.',
      '',
      '## **部署** 配置 & Env',
      'Configure `VANBLOG_SHARED_SECRET` here.',
      '',
      '```bash',
      '# This comment is NOT a heading',
      'docker compose up -d',
      '```',
      '',
      '### Next Section',
      'More details with ![diagram](data:image/png;base64,AAAABBBBCCCC).',
    ].join('\n');

    const sections = splitMarkdownSections(markdown);
    expect(sections).toHaveLength(3);
    expect(sections[0].heading).toBeNull();
    expect(sections[0].body).toContain('Intro paragraph');
    expect(sections[0].body).not.toContain('Ignored Frontmatter');

    expect(sections[1].heading).toBe('部署 配置 & Env');
    expect(sections[1].headingAnchor).toBe('部署 配置 & Env');
    expect(sections[1].body).toContain('VANBLOG_SHARED_SECRET');
    expect(sections[1].body).toContain('# This comment is NOT a heading');

    expect(sections[2].heading).toBe('Next Section');
    expect(sections[2].body).toContain('diagram');
    expect(sections[2].body).not.toContain('AAAABBBBCCCC');
  });

  it('matches rendered heading anchors when headings use italic, underline, KaTeX math, or escapes', () => {
    const markdown = [
      '## *Italic* and _Underline_ plus __Bold__ & $E=mc^2$ and VANBLOG_SHARED_SECRET \\#1',
      'Body text under styled heading.',
    ].join('\n');

    const sections = splitMarkdownSections(markdown);
    expect(sections).toHaveLength(1);
    expect(sections[0].headingAnchor).toBe(
      'Italic and Underline plus Bold & E=mc^2 and VANBLOG_SHARED_SECRET #1',
    );
  });

  it('keeps chunk sizes bounded with overlap inside the same heading and deterministic content hashes', () => {
    const longBody = Array.from({ length: 18 }, (_, idx) => `Sentence number ${idx + 1} explains hybrid vector search behavior in PostgreSQL.`).join(' ');
    const chunks = buildSearchChunksForSource({
      visibility: 'public',
      sourceType: 'article',
      sourceId: '42',
      title: 'Hybrid Search Internals',
      category: 'Architecture',
      tags: ['PostgreSQL', 'pgvector'],
      content: `## RRF Fusion\n${longBody}`,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.heading).toBe('RRF Fusion');
      expect(chunk.headingAnchor).toBe('RRF Fusion');
      expect(chunk.contentPlain.length).toBeLessThanOrEqual(520);
      expect(chunk.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(chunk.tokenizedHeading).toContain('rrf');
      expect(chunk.tokenizedContent).toContain('postgresql');
    }
    expect(chunks[0].contentHash).not.toBe(chunks[1].contentHash);
  });

  it('extracts readable MindElixir node topics and builds highlighted snippet segments', () => {
    const mindmapText = extractMindMapText('System topology overview', JSON.stringify({
      nodeData: {
        topic: 'Root Node',
        children: [{ topic: 'Postgres Vector' }, { topic: 'Redis Cache' }],
      },
    }));
    expect(mindmapText).toContain('Root Node');
    expect(mindmapText).toContain('Postgres Vector');
    expect(mindmapText).not.toContain('nodeData');

    const { snippet, snippetSegments } = buildChunkSnippet(
      'This deployment guide explains how pgvector HNSW indexes speed up retrieval.',
      'pgvector 检索',
      70,
    );
    expect(snippet).toContain('pgvector');
    expect(snippetSegments.some((segment) => segment.highlight && segment.text.toLowerCase() === 'pgvector')).toBe(
      true,
    );
  });

  it('excludes html-preview fence body from search chunks while indexing explicit titles and keeping normal html code blocks', () => {
    const markdown = [
      '## Interactive Demo Section',
      'Lead paragraph explaining the widget.',
      '',
      '```html-preview title="Interactive Sine Wave" height=420',
      '<style>.hidden-css-token { color: red; }</style>',
      '#not-a-heading-inside-html-preview',
      '<div id="secret-dom-marker">SecretWidgetBody</div>',
      '<script>const secretScriptVariable = "do-not-index";</script>',
      '```',
      '',
      '```html',
      '<div class="ordinary-html-snippet">VisibleHtmlExample</div>',
      '```',
    ].join('\n');

    const sections = splitMarkdownSections(markdown);
    expect(sections).toHaveLength(1);
    expect(sections[0].heading).toBe('Interactive Demo Section');
    expect(sections[0].body).toContain('Lead paragraph explaining the widget.');
    expect(sections[0].body).toContain('Interactive Sine Wave');
    expect(sections[0].body).toContain('VisibleHtmlExample');
    expect(sections[0].body).not.toContain('SecretWidgetBody');
    expect(sections[0].body).not.toContain('secretScriptVariable');
    expect(sections[0].body).not.toContain('hidden-css-token');
    expect(sections[0].body).not.toContain('not-a-heading-inside-html-preview');

    const chunks = buildSearchChunksForSource({
      visibility: 'public',
      sourceType: 'article',
      sourceId: '99',
      title: 'Interactive Post',
      content: markdown,
    });
    const combined = chunks.map((chunk) => chunk.contentPlain).join('\n');
    expect(combined).toContain('Interactive Sine Wave');
    expect(combined).not.toContain('SecretWidgetBody');
    expect(combined).not.toContain('secretScriptVariable');
  });

  it('excludes blockquote-nested and list-nested html-preview sources from sections and chunks', () => {
    const markdown = [
      '# Section One',
      '',
      '> Context text',
      '> > ```html-preview title="Quoted Chart"',
      '> > # FakeHeadingInsideQuote',
      '> > <script>const quotedLeakToken = "nope";</script>',
      '> > ```',
      '',
      '- Bullet item',
      '  ~~~html-preview title="List Tilde Card"',
      '  <div id="listLeakDom">listLeakValue</div>',
      '  ~~~',
      '',
      '```ts',
      'export const ordinaryCodeToken = true;',
      '```',
    ].join('\n');

    const chunks = buildSearchChunksForSource({
      visibility: 'public',
      sourceType: 'article',
      sourceId: '102',
      title: 'Nested Fences',
      content: markdown,
    });

    const combined = chunks.map((chunk) => `${chunk.heading || ''}\n${chunk.contentPlain}`).join('\n');
    expect(combined).toContain('Quoted Chart');
    expect(combined).toContain('List Tilde Card');
    expect(combined).toContain('ordinaryCodeToken');
    expect(combined).not.toContain('FakeHeadingInsideQuote');
    expect(combined).not.toContain('quotedLeakToken');
    expect(combined).not.toContain('listLeakDom');
    expect(combined).not.toContain('listLeakValue');
  });

  it('anchors snippet on the longest matching term, avoids splitting surrogate pairs, and cleans HTML entities and table separators', () => {
    const markdown = [
      '## Table Notes',
      'Alpha&nbsp;&amp;&nbsp;Beta &#39;quoted&#39; &lt;tag&gt; &mdash; done',
      '| Name | Value |',
      '| :--- | ---: |',
      '| Key | 42 |',
    ].join('\n');
    const sections = splitMarkdownSections(markdown);
    expect(sections[0].body).toContain("Alpha & Beta 'quoted' <tag> — done");
    expect(sections[0].body).toContain('| Name | Value |');
    expect(sections[0].body).toContain('| Key | 42 |');
    expect(sections[0].body).not.toContain('| :--- | ---: |');

    const filler = 'x'.repeat(220);
    const longContent = `中 ${filler} 分布式一致性算法实战详解 tail`;
    const anchored = buildChunkSnippet(longContent, '中 分布式一致性算法', 80);
    expect(anchored.snippet).toContain('分布式一致性算法');
    expect(anchored.snippet.startsWith('...')).toBe(true);
    expect(anchored.snippetSegments.some((seg) => seg.highlight && seg.text === '一致性')).toBe(
      true,
    );
    expect(anchored.snippetSegments.some((seg) => seg.highlight && seg.text === '算法')).toBe(true);

    const emojiText = `${'a'.repeat(10)}🚀🚀🚀${'b'.repeat(40)}`;
    const sliced = buildChunkSnippet(emojiText, '', 11);
    expect(sliced.snippet).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });
});
