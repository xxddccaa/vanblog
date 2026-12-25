// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const globals = read('styles/globals.css');
const overview = read('components/OverviewPostCard/index.tsx');
const markdown = read('styles/markdown-content.css').replace(
  /@import ['"]([^'"]+)['"];/g,
  (_, file: string) => (file.startsWith('./') ? read(`styles/${file}`) : ''),
);

function applyStyles(css: string) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
}

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('data-vb-elevation');
});

describe('code radius tokens', () => {
  it.each(['light', 'dark'])('uses the configured panel and button radii in %s mode', (mode) => {
    document.documentElement.className = mode;
    document.body.innerHTML = `<div class="markdown-body">
      <pre><div class="code-block-wrapper"><div class="header-right">
        <div class="code-copy-btn"></div><div class="code-toggle-btn"></div><div class="code-wrap-btn"></div>
      </div></div></pre>
      <div class="highlight"><pre><code>example</code></pre></div>
    </div>`;
    applyStyles(
      markdown
        .replaceAll('var(--vb-radius-md, 8px)', '18px')
        .replaceAll('var(--vb-radius-sm, 4px)', '12px'),
    );

    document.querySelectorAll('pre, .code-block-wrapper').forEach((panel) => {
      expect(getComputedStyle(panel).borderRadius).toBe('18px');
    });
    for (const action of ['copy', 'toggle', 'wrap']) {
      const button = document.querySelector(`.code-${action}-btn`)!;
      expect(getComputedStyle(button).borderRadius).toBe('12px');
    }
  });
});

describe('post card styling', () => {
  it('keeps directory items below the site name at desktop and mobile sizes', () => {
    const directory = read('styles/directory.module.css');
    const title = directory.match(/\.post h2\s*\{([^}]+)\}/)?.[1];
    expect(title).toContain('font-size: var(--vb-type-item)');
    expect(globals).toContain('--vb-type-item: 0.875rem;');
    expect(read('components/SectionHeading/index.module.css')).toContain('var(--vb-type-page)');
    const timeline = read('components/TimelinePage/timeline.module.css');
    expect(timeline).toContain('var(--vb-type-section)');
    expect(timeline).toMatch(/\.panel ul\s*\{[^}]*list-style:\s*none;/);
    expect(overview).not.toContain('var(--vb-type-item)');
  });

  it('scopes reading headings to full articles without changing embedded previews', () => {
    expect(markdown).toContain('.vanblog-prose #write:not(.vb-embedded-markdown) h1');
    expect(read('components/PostCard/title.tsx')).toContain('vb-article-title');
    expect(globals).toContain('font-size: var(--vb-type-article)');
  });

  it('aligns standard article and comment card horizontal padding without a narrow 50rem clamp', () => {
    const runtime = read('styles/markdown-runtime.css');
    expect(runtime).not.toContain('72ch');
    expect(runtime).not.toContain('(100% - 50rem) / 2');
    expect(runtime).toContain('.vanblog-width-mode-standard .vanblog-prose #write');
    expect(globals).toMatch(/\.post-card,\s*\.vb-comments\s*\{/);
  });

  it('keeps the featured accent on the left after the flat border shorthand', () => {
    expect(overview).toContain("data-vb-featured={isFeatured ? 'true' : undefined}");
    document.documentElement.dataset.vbElevation = 'flat';
    document.body.innerHTML = `<div class="post-card vb-surface-card" data-vb-featured="true"></div>
      <div class="post-card vb-surface-card"></div>`;
    applyStyles(
      globals
        .replaceAll('var(--vb-color-accent)', 'red')
        .replaceAll('var(--vb-color-border-rgb)', '42 42 42'),
    );

    const [featured, regular] = Array.from(document.querySelectorAll('.post-card'));
    expect(getComputedStyle(featured).borderLeft).toBe('2px solid rgb(255, 0, 0)');
    expect(getComputedStyle(regular).borderLeftWidth).toBe('1px');
    expect(getComputedStyle(featured).borderRight).toBe(getComputedStyle(regular).borderRight);
  });

  it('spaces metadata with the existing flex gap alone', () => {
    expect(globals).not.toMatch(/\.post-card-sub-title[^{}]*::?(before|after)/);
    for (const source of [overview, read('components/PostCard/title.tsx')]) {
      const rows = source.match(/className="post-card-sub-title[^"]*"/g) || [];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row).toContain('gap-x-2');
    }
  });

  it('triggers the stretched-link title underline animation on anchor hover and focus-visible', () => {
    expect(overview).toContain('vb-stretched-link');
    expect(overview).toContain('ua ua-link');
    expect(globals).toMatch(
      /\.vb-stretched-link:hover\s+\.ua::before,\s*\.vb-stretched-link:focus-visible\s+\.ua::before\s*\{[^}]*width:\s*100%;[^}]*left:\s*0;[^}]*right:\s*0;/,
    );
  });
});
