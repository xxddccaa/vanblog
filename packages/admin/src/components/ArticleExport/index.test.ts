import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getArticleByIdMock = vi.fn();
const messageErrorMock = vi.fn();
const mermaidInitializeMock = vi.fn();
const mermaidRenderMock = vi.fn();

vi.mock('@/services/van-blog/api', () => ({
  getArticleById: (...args: any[]) => getArticleByIdMock(...args),
}));

vi.mock('antd', () => ({
  message: {
    error: (...args: any[]) => messageErrorMock(...args),
  },
}));

vi.mock('mermaid', () => ({
  default: {
    initialize: (...args: any[]) => mermaidInitializeMock(...args),
    render: (...args: any[]) => mermaidRenderMock(...args),
  },
}));

describe('ArticleExport sanitization and offline assets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.head.innerHTML = '';
    document.documentElement.classList.remove('dark');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('has no hardcoded cdn.jsdelivr.net URLs in ArticleExport source', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8');
    expect(source).not.toContain('cdn.jsdelivr.net');
  });

  it('sanitizes HTML and Mermaid SVG before writing to about:blank and omits scripts and CDN links', async () => {
    vi.useFakeTimers();

    const localLink = document.createElement('link');
    localLink.rel = 'stylesheet';
    localLink.href = '/admin/katex-chunk.css';
    document.head.appendChild(localLink);

    const externalLink = document.createElement('link');
    externalLink.rel = 'stylesheet';
    externalLink.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css';
    document.head.appendChild(externalLink);

    const inlineStyle = document.createElement('style');
    inlineStyle.textContent = '@font-face { src: url(/admin/static/KaTeX_Main-Regular.woff2); }';
    document.head.appendChild(inlineStyle);

    getArticleByIdMock.mockResolvedValueOnce({
      data: {
        title: 'Export <script>alert(0)</script> Title',
        content: [
          'Hello **world** $E=mc^2$',
          '',
          '<img src="x" onerror="alert(1)" />',
          '<script>alert(2)</script>',
          '<iframe src="https://evil.example"></iframe>',
          '<a href="javascript:alert(3)">raw-evil</a>',
          '',
          '[evil](javascript:alert(7))',
          '',
          '```mermaid',
          'graph TD',
          '  A --> B',
          '```',
        ].join('\n'),
      },
    });

    mermaidRenderMock.mockResolvedValueOnce({
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" class="flowchart" viewBox="0 0 100 50">',
        '<script>alert(4)</script>',
        '<foreignObject><body><img src="x" onerror="alert(5)"/></body></foreignObject>',
        '<g class="node"><rect width="10" height="10" onload="alert(6)" />',
        '<g class="label"><text>Node label</text></g></g>',
        '</svg>',
      ].join(''),
    });

    const writtenChunks: string[] = [];
    const printMock = vi.fn();
    const focusMock = vi.fn();
    const closeMock = vi.fn();
    const openMock = vi.fn();

    vi.spyOn(window, 'open').mockReturnValue({
      closed: false,
      focus: focusMock,
      print: printMock,
      document: {
        open: openMock,
        write: (chunk: string) => writtenChunks.push(chunk),
        close: closeMock,
      },
    } as unknown as Window);

    const { exportArticlePdf } = await import('./index');
    await exportArticlePdf(42);

    expect(openMock).toHaveBeenCalledTimes(1);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(mermaidInitializeMock).toHaveBeenCalledTimes(1);
    expect(mermaidRenderMock).toHaveBeenCalledTimes(1);

    const exportedHtml = writtenChunks.join('');
    expect(exportedHtml).not.toContain('cdn.jsdelivr.net');
    expect(exportedHtml).not.toMatch(/<script\b/i);
    expect(exportedHtml).toContain('/admin/katex-chunk.css');
    expect(exportedHtml).toContain(`${window.location.origin}/admin/static/KaTeX_Main-Regular.woff2`);

    const parsed = new DOMParser().parseFromString(exportedHtml, 'text/html');
    const target = parsed.getElementById('md-render-target');
    expect(target).not.toBeNull();
    expect(parsed.querySelector('script')).toBeNull();
    expect(parsed.querySelector('iframe')).toBeNull();
    expect(parsed.querySelector('foreignObject')).toBeNull();
    expect(target?.querySelector('[onerror]')).toBeNull();
    expect(target?.querySelector('[onload]')).toBeNull();
    expect(target?.innerHTML).not.toMatch(/javascript:/i);
    expect(target?.querySelector('strong')?.textContent).toBe('world');
    expect(target?.querySelector('.katex')).not.toBeNull();
    const flowchart = target?.querySelector('.bytemd-mermaid svg');
    expect(flowchart?.getAttribute('fill')).toBe('#1e293b');
    expect(flowchart?.querySelector('.node > rect')?.getAttribute('fill')).toBe('#dbeafe');
    expect(flowchart?.querySelector('.node text')?.getAttribute('text-anchor')).toBe('middle');
    expect(parsed.querySelector('h1')?.textContent).toBe('Export <script>alert(0)</script> Title');

    vi.advanceTimersByTime(500);
    expect(focusMock).toHaveBeenCalledTimes(1);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(messageErrorMock).not.toHaveBeenCalled();
  });

  it('strips <style> elements in sanitizeExportHtml and buildExportDocumentHtml while preserving inline style attributes', async () => {
    const { sanitizeExportHtml, buildExportDocumentHtml } = await import('./index');
    const maliciousBody =
      '<div class="katex"><span class="strut" style="height:0.6444em"></span>ok</div><style>body{background:url(https://evil.example/leak)}</style>';

    const sanitized = sanitizeExportHtml(maliciousBody);
    expect(sanitized).not.toMatch(/<style\b/i);
    expect(sanitized).not.toContain('evil.example');
    expect(sanitized).toContain('style="height:0.6444em"');

    const docHtml = buildExportDocumentHtml({
      title: 'Style Test',
      themeMode: 'light',
      bodyHtml: maliciousBody,
    });
    const parsed = new DOMParser().parseFromString(docHtml, 'text/html');
    const target = parsed.getElementById('md-render-target');
    expect(target?.querySelector('style')).toBeNull();
    expect(target?.innerHTML).not.toContain('evil.example');
    expect(target?.querySelector('span.strut')?.getAttribute('style')).toBe('height:0.6444em');
  });
});
