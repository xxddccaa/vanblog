// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KATEX_TAG_SPACE_VAR } from '../components/Markdown/katexTagSpace';
import { ThemeContext } from '../utils/themeContext';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/dynamic', async () => {
  const ReactMod = await import('react');
  return {
    default: (loader: () => Promise<{ default: React.ComponentType<any> }>) => {
      const Lazy = ReactMod.lazy(loader);
      return (props: Record<string, unknown>) =>
        ReactMod.createElement(
          ReactMod.Suspense,
          { fallback: null },
          ReactMod.createElement(Lazy, props),
        );
    },
  };
});

vi.mock('../components/Markdown/mermaidTheme', () => ({
  customMermaidPlugin: () => ({ name: 'mermaid' }),
  normalizeMermaidThemeMode: (mode?: string) => (mode === 'dark' ? 'dark' : 'light'),
}));
vi.mock('../components/Markdown/mermaidExport', () => ({
  customMermaidExportPlugin: () => ({ name: 'mermaid-export' }),
}));
vi.mock('../components/Markdown/diagrams', () => ({
  diagramPlugin: () => ({ name: 'diagrams' }),
}));
vi.mock('../components/Markdown/htmlPreview', () => ({
  htmlPreviewPlugin: () => ({ name: 'html-preview' }),
}));
vi.mock('../components/Markdown/codeBlock', () => ({
  customCodeBlock: () => ({ name: 'code-block' }),
}));

vi.mock('../components/Comments', () => ({
  default: () => React.createElement('div'),
}));
vi.mock('../components/TocMobile', () => ({
  default: () => null,
}));
vi.mock('../components/SharePosterModal', () => ({
  default: () => null,
}));
vi.mock('../components/ArticleReactions', () => ({
  default: () => null,
}));
vi.mock('../components/UnLockCard', () => ({
  default: ({
    setLock,
    setContent,
  }: {
    setLock: (value: boolean) => void;
    setContent: (value: string) => void;
  }) =>
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-unlock',
        onClick: () => {
          setContent(window.__UNLOCKED_MARKDOWN || '');
          setLock(false);
        },
      },
      'Unlock',
    ),
}));

vi.mock('../components/Layout', () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-layout': 'true' }, children),
}));
vi.mock('../components/AuthorCard', () => ({
  default: () => null,
}));
vi.mock('../components/ImageUpload', () => ({
  default: () => null,
}));
vi.mock('../api/getMoments', () => ({
  getMoments: vi.fn(),
  createMoment: vi.fn(),
}));

declare global {
  interface Window {
    __UNLOCKED_MARKDOWN?: string;
  }
}

const SIX_TERM_TEX = `${Array.from({ length: 6 }, (_, i) => `x_{${i + 1}}`).join(' + ')} \\tag{12}`;
const WIDE_TAG_TEX = `${Array.from({ length: 28 }, (_, i) => `x_{${i + 1}}`).join(
  ' + ',
)} \\tag{12.34.56}`;
const SIX_TERM_MD = `\\[ ${SIX_TERM_TEX} \\]`;
const WIDE_TAG_MD = `\\[ ${WIDE_TAG_TEX} \\]`;

function tagWidthFor(element: HTMLElement): number | null {
  if (element.classList.contains('katex-tag')) {
    return element.textContent?.includes('12.34.56') ? 80.67 : 32.27;
  }
  return null;
}

function installTagRectMock() {
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!;
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value(this: HTMLElement) {
      const tagW = tagWidthFor(this);
      if (tagW !== null) {
        return {
          x: 0,
          y: 0,
          left: 0,
          right: tagW,
          top: 0,
          bottom: 20,
          width: tagW,
          height: 20,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        x: 0,
        y: 0,
        left: 0,
        right: 326,
        top: 0,
        bottom: 24,
        width: 326,
        height: 24,
        toJSON: () => ({}),
      } as DOMRect;
    },
  });
  return () => {
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', desc);
  };
}

async function flushEffects() {
  await act(async () => {
    await vi.dynamicImportSettled();
    await Promise.resolve();
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function expectedSpaceFor(htmlPart: HTMLElement): string {
  const tag = Array.from(htmlPart.children).find((child) =>
    child.classList.contains('katex-tag'),
  ) as HTMLElement;
  const tagWidth = tagWidthFor(tag);
  const fontSize = parseFloat(getComputedStyle(htmlPart).fontSize) || 16;
  return `${Math.ceil((tagWidth ?? 0) + fontSize * 0.5)}px`;
}

describe('client-rendered ByteMD Markdown KaTeX tag spacing', () => {
  let restoreRect: (() => void) | undefined;

  afterEach(() => {
    restoreRect?.();
    restoreRect = undefined;
    document.body.innerHTML = '';
    delete window.__UNLOCKED_MARKDOWN;
  });

  it('applies measured tag space in ByteMD Viewer on mount and re-syncs across content and theme remounts', async () => {
    restoreRect = installTagRectMock();
    const { default: Markdown } = await import('../components/Markdown');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Markdown content={`${SIX_TERM_MD}\n\n${WIDE_TAG_MD}`} />);
      });
      await flushEffects();

      const displays = host.querySelectorAll<HTMLElement>('.katex-display');
      expect(displays.length).toBe(2);
      displays.forEach((display) => {
        const htmlPart = display.querySelector<HTMLElement>('.katex-html')!;
        expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe(
          expectedSpaceFor(htmlPart),
        );
      });
      const firstSpace = displays[0]
        .querySelector<HTMLElement>('.katex-html')!
        .style.getPropertyValue(KATEX_TAG_SPACE_VAR);
      const secondSpace = displays[1]
        .querySelector<HTMLElement>('.katex-html')!
        .style.getPropertyValue(KATEX_TAG_SPACE_VAR);
      expect(parseFloat(secondSpace)).toBeGreaterThan(parseFloat(firstSpace));
      expect(secondSpace).not.toBe('3em');

      await act(async () => {
        root.render(
          <ThemeContext.Provider value={{ theme: 'dark', setTheme: vi.fn() }}>
            <Markdown content={WIDE_TAG_MD} embedded />
          </ThemeContext.Provider>,
        );
      });
      await flushEffects();

      const remountedDisplay = host.querySelector('.katex-display')!;
      const remountedHtml = remountedDisplay.querySelector<HTMLElement>('.katex-html')!;
      expect(host.querySelector('[data-vb-mermaid-theme="dark"]')).not.toBeNull();
      expect(remountedHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe(
        expectedSpaceFor(remountedHtml),
      );
      expect(parseFloat(remountedHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR))).toBeGreaterThan(
        80,
      );

      await act(async () => {
        root.render(<Markdown content={`${WIDE_TAG_MD}\n\n${SIX_TERM_MD}`} />);
      });
      await flushEffects();
      const updatedDisplays = host.querySelectorAll<HTMLElement>('.katex-display');
      expect(updatedDisplays.length).toBe(2);
      updatedDisplays.forEach((display) => {
        const htmlPart = display.querySelector<HTMLElement>('.katex-html')!;
        expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe(
          expectedSpaceFor(htmlPart),
        );
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('applies measured tag space in RichPostCard after client unlock', async () => {
    restoreRect = installTagRectMock();
    window.__UNLOCKED_MARKDOWN = WIDE_TAG_MD;
    const { default: RichPostCard } = await import('../components/RichPostCard');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <RichPostCard
            id="locked-math"
            articleId={88}
            title="Private Math Post"
            updatedAt={new Date('2026-12-01T00:00:00.000Z')}
            createdAt={new Date('2026-12-01T00:00:00.000Z')}
            catelog="Tech"
            categories={['Tech']}
            initialContent=""
            contentFormat="markdown"
            initialRenderedHtml=""
            initialHasToc={false}
            initialTocItems={[]}
            type="article"
            tags={[]}
            enableComment="false"
            top={0}
            private={true}
            privateSite={false}
            publicDiscoverable={true}
            openArticleLinksInNewWindow={false}
            copyrightAggreement="CC BY"
            customCopyRight={null}
            showExpirationReminder={false}
            showEditButton={false}
            hideDonate={true}
            hideCopyRight={true}
          />,
        );
      });
      await flushEffects();

      expect(host.querySelector('.katex-tag')).toBeNull();
      const unlockBtn = host.querySelector<HTMLButtonElement>('[data-testid="mock-unlock"]')!;
      expect(unlockBtn).not.toBeNull();

      await act(async () => {
        unlockBtn.click();
      });
      await flushEffects();

      const tag = host.querySelector<HTMLElement>('.katex-tag');
      expect(tag).not.toBeNull();
      expect(tag!.textContent).toContain('12.34.56');
      const htmlPart = tag!.parentElement as HTMLElement;
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe(expectedSpaceFor(htmlPart));
      expect(parseFloat(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR))).toBeGreaterThan(80);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('applies measured tag space for client-rendered moments without initialRenderedHtml', async () => {
    restoreRect = installTagRectMock();
    const { default: MomentPage } = await import('../page-components/moment');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <MomentPage
            initialMoments={[
              {
                id: 1,
                content: SIX_TERM_MD,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
              },
            ]}
            initialTotal={1}
            authorCardProps={{}}
            {...({} as any)}
          />,
        );
      });
      await flushEffects();

      const tag = host.querySelector<HTMLElement>('.katex-tag');
      expect(tag).not.toBeNull();
      const htmlPart = tag!.parentElement as HTMLElement;
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe(expectedSpaceFor(htmlPart));
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).not.toBe('3em');
      expect(htmlPart.closest('.vb-embedded-markdown')).not.toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
