// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CommentMarkdown from '../components/CommentMarkdown';
import { KATEX_TAG_SPACE_VAR } from '../components/Markdown/katexTagSpace';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const NARROW_TAG_WIDTH = 21.7;
const WIDE_TAG_WIDTH = 66.8;

const NARROW_TAG_MD =
  '$$' +
  '\n' +
  Array.from({ length: 6 }, (_, i) => `x_{${i + 1}}`).join(' + ') +
  ' \\tag{1}' +
  '\n' +
  '$$';
const WIDE_TAG_MD =
  '$$' +
  '\n' +
  Array.from({ length: 28 }, (_, i) => `x_{${i + 1}}`).join(' + ') +
  ' \\tag{12.34.56}' +
  '\n' +
  '$$';
const PLAIN_MD = '$$' + '\n' + 'E = mc^2' + '\n' + '$$';

function mockTagRects() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const isTag = this.classList.contains('katex-tag');
    const width = isTag
      ? this.textContent?.includes('12.34.56')
        ? WIDE_TAG_WIDTH
        : NARROW_TAG_WIDTH
      : 278;
    const height = isTag ? 20 : 24;
    return {
      x: 0,
      y: 0,
      left: 0,
      right: width,
      top: 0,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

function loadCommentStyles() {
  const stylesDir = path.resolve(__dirname, '../styles');
  const css = ['markdown-tokens.css', 'comments.css']
    .map((file) => fs.readFileSync(path.join(stylesDir, file), 'utf8'))
    .join('\n');
  const style = document.createElement('style');
  style.setAttribute('data-comment-katex-style', 'true');
  style.textContent = `${css}\n.vb-comment-markdown .katex-html { font-size: 20px; }`;
  document.head.appendChild(style);
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

async function waitForSelector(
  host: HTMLElement,
  selector: string,
  timeoutMs = 5000,
): Promise<HTMLElement> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await flushEffects();
    const found = host.querySelector<HTMLElement>(selector);
    if (found) {
      return found;
    }
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    });
  }
  throw new Error(`Timed out waiting for selector "${selector}"`);
}

describe('CommentMarkdown KaTeX tag spacing', () => {
  let rectSpy: ReturnType<typeof mockTagRects> | undefined;

  afterEach(() => {
    rectSpy?.mockRestore();
    rectSpy = undefined;
    document.head
      .querySelectorAll('style[data-comment-katex-style="true"]')
      .forEach((el) => el.remove());
    document.body.innerHTML = '';
  });

  it('measures tag space in comment and shared preview markup instead of the 3em fallback', async () => {
    rectSpy = mockTagRects();
    loadCommentStyles();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(<CommentMarkdown content={NARROW_TAG_MD} />);
      });
      await waitForSelector(host, '.katex-display');

      const wrapper = host.querySelector<HTMLElement>('.vb-comment-markdown')!;
      const markdownBody = wrapper.querySelector<HTMLElement>('.markdown-body')!;
      const display = markdownBody.querySelector<HTMLElement>('.katex-display')!;
      const htmlPart = display.querySelector<HTMLElement>(':scope > .katex > .katex-html')!;
      const tag = htmlPart.querySelector<HTMLElement>(':scope > .katex-tag')!;

      expect(wrapper).not.toBeNull();
      expect(markdownBody).not.toBeNull();
      expect(display).not.toBeNull();
      expect(htmlPart).not.toBeNull();
      expect(tag).not.toBeNull();
      expect(display.parentElement?.classList.contains('math-display')).toBe(true);

      expect(getComputedStyle(wrapper).overflow).toBe('hidden');
      expect(getComputedStyle(display).overflowX).toBe('auto');
      expect(getComputedStyle(display).maxWidth).toBe('100%');

      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');
      expect(getComputedStyle(htmlPart).getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).not.toBe('3em');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('adapts space to wide tags and re-syncs when Viewer content changes or drops tags', async () => {
    rectSpy = mockTagRects();
    loadCommentStyles();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(<CommentMarkdown content={NARROW_TAG_MD} />);
      });
      await waitForSelector(host, '.katex-display');

      const firstHtml = host.querySelector<HTMLElement>('.katex-html')!;
      expect(firstHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');

      await act(async () => {
        root.render(<CommentMarkdown content={WIDE_TAG_MD} />);
      });
      await waitForSelector(host, '.katex-tag');

      const wideHtml = host.querySelector<HTMLElement>('.katex-html')!;
      expect(wideHtml).not.toBe(firstHtml);
      expect(wideHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('77px');

      await act(async () => {
        root.render(<CommentMarkdown content={PLAIN_MD} />);
      });
      await flushEffects();

      expect(host.querySelector('.katex-tag')).toBeNull();
      const plainHtml = host.querySelector<HTMLElement>('.katex-html')!;
      expect(plainHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('keeps the strict comment sanitizer intact while measuring tagged math', async () => {
    rectSpy = mockTagRects();
    loadCommentStyles();

    const attackMarkdown = [
      NARROW_TAG_MD,
      '',
      '<script>window.__commentXss = 1</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="https://evil.example/a.png" onerror="window.__commentXss = 2">',
      '<span style="position:fixed;inset:0" class="fixed inset-0 z-50">overlay</span>',
      '[bad link](javascript:alert(1))',
      '$\\href{javascript:alert(2)}{click}$',
    ].join('\n');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(<CommentMarkdown content={attackMarkdown} />);
      });
      await waitForSelector(host, '.katex-html');

      const wrapper = host.querySelector<HTMLElement>('.vb-comment-markdown')!;
      expect(wrapper.querySelector('script, iframe, svg')).toBeNull();
      expect((window as any).__commentXss).toBeUndefined();
      expect(wrapper.innerHTML).not.toContain('<script');
      expect(wrapper.innerHTML).not.toContain('javascript:');
      expect(wrapper.innerHTML).not.toContain('onerror=');
      expect(wrapper.querySelector('[style*="position"]')).toBeNull();
      expect(wrapper.querySelector('.fixed')).toBeNull();

      const links = Array.from(wrapper.querySelectorAll('a'));
      for (const link of links) {
        expect(link.getAttribute('href') || '').not.toMatch(/^javascript:/i);
        expect(link.getAttribute('rel')).toContain('nofollow');
      }

      const htmlPart = wrapper.querySelector<HTMLElement>('.katex-html')!;
      expect(wrapper.querySelector('.katex-tag')).not.toBeNull();
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('disconnects tag measurement observers when CommentMarkdown unmounts', async () => {
    rectSpy = mockTagRects();
    loadCommentStyles();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    await act(async () => {
      root.render(<CommentMarkdown content={NARROW_TAG_MD} />);
    });
    await flushEffects();

    const wrapper = host.querySelector<HTMLElement>('.vb-comment-markdown')!;
    const tag = wrapper.querySelector<HTMLElement>('.katex-tag')!;
    const htmlPart = wrapper.querySelector<HTMLElement>('.katex-html')!;
    expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');

    await act(async () => {
      root.unmount();
    });
    host.remove();

    rectSpy.mockImplementation(function (this: HTMLElement) {
      const width = this === tag ? 150 : 278;
      return {
        x: 0,
        y: 0,
        left: 0,
        right: width,
        top: 0,
        bottom: 20,
        width,
        height: 20,
        toJSON: () => ({}),
      } as DOMRect;
    });
    window.dispatchEvent(new Event('resize'));
    wrapper.appendChild(document.createElement('span'));
    await flushEffects();

    expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('32px');
  });
});
