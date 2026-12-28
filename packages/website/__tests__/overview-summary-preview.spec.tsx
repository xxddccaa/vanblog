// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import OverviewPostCard from '../components/OverviewPostCard';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const baseProps: React.ComponentProps<typeof OverviewPostCard> = {
  id: 1,
  title: 'Summary Card Title',
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  catelog: 'General',
  summaryHtml: '<p>Default summary</p>',
  private: false,
  top: 0,
  enableComment: 'false' as const,
  openArticleLinksInNewWindow: false,
  showEditButton: false,
  showExpirationReminder: false,
};

const LONG_SUMMARY_HTML =
  '<p><a id="visible-top" href="/visible-summary-link" data-y="20">Visible summary link</a></p>' +
  '<p><a id="straddle-link" href="/straddle-summary-link" data-y="145" data-h="62">Straddling summary link</a></p>' +
  Array.from({ length: 8 }, (_, i) => `<p>Row ${i + 1} content line</p>`).join('') +
  '<p><a id="visible-mid" href="/visible-mid-link" data-y="120" data-h="24">Second visible link</a></p>' +
  '<table id="clipped-table" data-y="210" data-h="60" style="display: block; overflow-x: auto;"><tr><td>Wide table cell</td></tr></table>' +
  '<div id="clipped-scroll-div" data-y="155" data-h="50" style="overflow-x: auto;">Scrollable region</div>' +
  '<p><a id="clipped-link" href="/clipped-summary-link" data-y="500">Clipped summary link</a></p>' +
  '<p><a id="custom-tabindex-link" href="/custom-tabindex-link" data-y="560" tabindex="0">Custom tabindex link</a></p>';

const SHORT_SUMMARY_HTML =
  '<p><a href="/short-visible-link" data-y="20">Short summary link</a></p><p>Short body</p>';

const CLAMP_VIEWPORT_TOP = 49;
const ACCENT_RGB = 'rgb(37, 99, 235)';

function makeRect(top: number, height: number, width = 326): DOMRect {
  return {
    x: 0,
    y: top,
    left: 0,
    right: width,
    top,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect;
}

function installGeometryMock(geometry: { clientHeight: number; scrollHeight: number }) {
  const clientHeightDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
  const scrollHeightDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!;
  const rectDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!;

  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-vb-summary-clamp')) return geometry.clientHeight;
      return clientHeightDesc.get!.call(this);
    },
  });
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-vb-summary-clamp')) return geometry.scrollHeight;
      return scrollHeightDesc.get!.call(this);
    },
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value(this: HTMLElement) {
      if (this.hasAttribute('data-vb-summary-clamp')) {
        return makeRect(CLAMP_VIEWPORT_TOP, geometry.clientHeight);
      }
      const clamp = this.closest<HTMLElement>('[data-vb-summary-clamp]');
      if (clamp && this.hasAttribute('data-y')) {
        const offsetY = Number(this.getAttribute('data-y') || '0');
        const height = Number(this.getAttribute('data-h') || '24');
        return makeRect(CLAMP_VIEWPORT_TOP + offsetY - clamp.scrollTop, height);
      }
      if (this.classList.contains('vb-stretched-link')) {
        return makeRect(10, 24);
      }
      if (this.tagName === 'A' && this.closest('.post-card')) {
        return makeRect(40, 20);
      }
      return rectDesc.value.call(this);
    },
  });

  return () => {
    Object.defineProperty(Element.prototype, 'clientHeight', clientHeightDesc);
    Object.defineProperty(Element.prototype, 'scrollHeight', scrollHeightDesc);
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', rectDesc);
  };
}

function isScrollableInTest(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  return (
    ['auto', 'scroll'].includes(style.overflowX) || ['auto', 'scroll'].includes(style.overflowY)
  );
}

function getSequentialTabbables(card: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  card.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.hasAttribute('disabled')) return;
    const tabindex = el.getAttribute('tabindex');
    if (tabindex === '-1') return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const nativeFocusable =
      el.matches('a[href], button, input, select, textarea, summary, iframe') ||
      isScrollableInTest(el);
    if (tabindex !== null || nativeFocusable) result.push(el);
  });
  return result;
}

describe('OverviewPostCard borders and summary preview clamping', () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;
  const cleanups: Array<() => void> = [];

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = undefined;
    container?.remove();
    container = undefined;
    while (cleanups.length) cleanups.pop()?.();
    document.head.querySelectorAll('style[data-test-style="true"]').forEach((el) => el.remove());
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.vbElevation;
  });

  function mountCard() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  async function renderCard(props: Partial<React.ComponentProps<typeof OverviewPostCard>>) {
    if (!root) mountCard();
    await act(async () => {
      root!.render(<OverviewPostCard {...baseProps} {...props} />);
    });
    return container!;
  }

  it('produces effective borders and keeps featured left accent color in light, dark, and flat modes', () => {
    const globalsCss = fs.readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');
    const productionResetCss = `
      :root {
        --vb-color-border-rgb: 148 163 184;
        --vb-color-accent: #2563eb;
        --vb-color-surface: #ffffff;
        --vb-color-ink: #0f172a;
      }
      .vb-surface-card { border: 0; border-radius: var(--vb-radius-md, 8px); }
      .dark .vb-surface-card { border-color: transparent; }
    `;
    const style = document.createElement('style');
    style.setAttribute('data-test-style', 'true');
    style.textContent = `${globalsCss
      .replaceAll('var(--vb-color-border-rgb)', '148 163 184')
      .replaceAll('var(--vb-color-accent)', '#2563eb')}\n${productionResetCss}`;
    document.head.appendChild(style);

    const html = renderToStaticMarkup(
      <>
        <OverviewPostCard {...baseProps} summaryHtml={SHORT_SUMMARY_HTML} />
        <OverviewPostCard
          {...baseProps}
          id={2}
          variant="featured"
          summaryHtml={SHORT_SUMMARY_HTML}
        />
      </>,
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = html;
    const [regularCard, featuredCard] = Array.from(
      container.querySelectorAll<HTMLElement>('.vb-overview-card'),
    );

    for (const dark of [false, true]) {
      document.documentElement.classList.toggle('dark', dark);
      for (const flat of [false, true]) {
        if (flat) document.documentElement.dataset.vbElevation = 'flat';
        else delete document.documentElement.dataset.vbElevation;

        expect(getComputedStyle(regularCard).borderTopStyle).toBe('solid');
        expect(getComputedStyle(regularCard).borderTopWidth).toBe('1px');
        expect(getComputedStyle(regularCard).borderTopColor).not.toBe(ACCENT_RGB);
        expect(getComputedStyle(regularCard).borderTopColor).not.toBe('rgba(0, 0, 0, 0)');

        expect(getComputedStyle(featuredCard).borderLeftStyle).toBe('solid');
        expect(getComputedStyle(featuredCard).borderLeftWidth).toBe('2px');
        expect(getComputedStyle(featuredCard).borderLeftColor).toBe(ACCENT_RGB);
        expect(getComputedStyle(featuredCard).borderRightWidth).toBe('1px');
        if (flat) {
          expect(getComputedStyle(regularCard).boxShadow).toBe('none');
          expect(getComputedStyle(featuredCard).boxShadow).toBe('none');
        }
      }
    }
  });

  it('shows the fade only when a long summary actually overflows and removes clipped links from Tab order', async () => {
    cleanups.push(installGeometryMock({ clientHeight: 168, scrollHeight: 600 }));
    const el = await renderCard({ summaryHtml: LONG_SUMMARY_HTML });

    const clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(clampBox).not.toBeNull();
    expect(clampBox.getAttribute('data-vb-summary-clamped')).toBe('true');
    expect(clampBox.className).toContain('after:bg-gradient-to-b');

    expect(clampBox.querySelector('#visible-top')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#visible-mid')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#straddle-link')?.getAttribute('tabindex')).toBe('-1');
    expect(clampBox.querySelector('#clipped-link')?.getAttribute('tabindex')).toBe('-1');
    expect(clampBox.querySelector('#custom-tabindex-link')?.getAttribute('tabindex')).toBe('-1');
    expect(clampBox.querySelector('#clipped-table')?.getAttribute('tabindex')).toBe('-1');
    expect(clampBox.querySelector('#clipped-scroll-div')?.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps straddling links and clipped native scroll regions out of a sequential Tab walk while preserving visible controls', async () => {
    cleanups.push(installGeometryMock({ clientHeight: 168, scrollHeight: 600 }));
    const el = await renderCard({ summaryHtml: LONG_SUMMARY_HTML });
    const card = el.querySelector<HTMLElement>('.post-card')!;
    const clampBox = card.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;

    const tabbables = getSequentialTabbables(card);
    const tabbableIds = tabbables.map((node) => node.id);
    expect(tabbableIds).not.toContain('straddle-link');
    expect(tabbableIds).not.toContain('clipped-link');
    expect(tabbableIds).not.toContain('custom-tabindex-link');
    expect(tabbableIds).not.toContain('clipped-table');
    expect(tabbableIds).not.toContain('clipped-scroll-div');
    expect(tabbableIds).toContain('visible-top');
    expect(tabbableIds).toContain('visible-mid');

    const focusedIds: string[] = [];
    for (const target of tabbables) {
      await act(async () => {
        target.focus();
      });
      expect(clampBox.scrollTop).toBe(0);
      focusedIds.push(document.activeElement?.id || '');
    }

    expect(focusedIds).toContain('visible-top');
    expect(focusedIds).toContain('visible-mid');
    expect(focusedIds).not.toContain('straddle-link');
    expect(focusedIds).not.toContain('clipped-table');
    expect(focusedIds).not.toContain('clipped-scroll-div');
    expect(clampBox.scrollTop).toBe(0);

    await act(async () => {
      clampBox.querySelector<HTMLElement>('#visible-mid')!.focus();
    });
    expect(document.activeElement?.id).toBe('visible-mid');
    expect(clampBox.scrollTop).toBe(0);
  });

  it('recovers from focusin after the browser has already scrolled to a cross-boundary link or table', async () => {
    cleanups.push(installGeometryMock({ clientHeight: 168, scrollHeight: 600 }));
    const el = await renderCard({ summaryHtml: LONG_SUMMARY_HTML });
    const clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    const straddleLink = clampBox.querySelector<HTMLAnchorElement>('#straddle-link')!;
    const clippedTable = clampBox.querySelector<HTMLElement>('#clipped-table')!;

    clampBox.scrollTop = 49;
    await act(async () => {
      straddleLink.focus();
    });
    expect(document.activeElement).not.toBe(straddleLink);
    expect(document.activeElement?.classList.contains('vb-stretched-link')).toBe(true);
    expect(clampBox.scrollTop).toBe(0);

    await act(async () => {
      clampBox.querySelector<HTMLElement>('#visible-top')!.focus();
    });
    clampBox.scrollTop = 200;
    await act(async () => {
      clippedTable.focus();
    });
    expect(document.activeElement).not.toBe(clippedTable);
    expect(document.activeElement?.classList.contains('vb-stretched-link')).toBe(true);
    expect(clampBox.scrollTop).toBe(0);
  });

  it('never fades unclamped short summaries and restores tabindex when content shrinks', async () => {
    const geometry = { clientHeight: 168, scrollHeight: 600 };
    cleanups.push(installGeometryMock(geometry));
    const el = await renderCard({ summaryHtml: LONG_SUMMARY_HTML });
    let clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(clampBox.getAttribute('data-vb-summary-clamped')).toBe('true');

    geometry.scrollHeight = 96;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });

    clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(clampBox.getAttribute('data-vb-summary-clamped')).toBeNull();
    expect(clampBox.className).not.toContain('after:bg-gradient-to-b');
    expect(clampBox.querySelector('#straddle-link')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#clipped-link')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#clipped-table')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#custom-tabindex-link')?.getAttribute('tabindex')).toBe('0');
    expect(clampBox.scrollTop).toBe(0);
  });

  it('keeps short summaries fade-free on mount and renders private notice outside any clamp container', async () => {
    cleanups.push(installGeometryMock({ clientHeight: 168, scrollHeight: 80 }));
    const shortEl = await renderCard({ summaryHtml: SHORT_SUMMARY_HTML });
    const shortClamp = shortEl.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(shortClamp).not.toBeNull();
    expect(shortClamp.getAttribute('data-vb-summary-clamped')).toBeNull();
    expect(shortClamp.className).not.toContain('after:bg-gradient-to-b');
    expect(shortClamp.querySelector('a')?.getAttribute('tabindex')).toBeNull();

    await act(async () => {
      root?.unmount();
    });
    root = undefined;
    container?.remove();

    const privateEl = await renderCard({ private: true, summaryHtml: LONG_SUMMARY_HTML });
    expect(privateEl.textContent).toContain('该文章已加密');
    expect(privateEl.querySelector('[data-vb-summary-clamp]')).toBeNull();
    expect(privateEl.innerHTML).not.toContain('max-h-[10.5rem]');
    expect(privateEl.innerHTML).not.toContain('after:bg-gradient-to-b');
  });

  it('excludes clipped .code-content-wrapper and .vb-diagram-container scroll regions from Tab order and restores them when unclamped', async () => {
    const style = document.createElement('style');
    style.setAttribute('data-test-style', 'true');
    style.textContent = '.code-content-wrapper, .vb-diagram-container { overflow-x: auto; }';
    document.head.appendChild(style);

    const geometry = { clientHeight: 168, scrollHeight: 600 };
    cleanups.push(installGeometryMock(geometry));
    const html =
      '<p><a id="visible-top" href="/top" data-y="20">Visible link</a></p>' +
      '<div id="clipped-code-wrapper" class="code-content-wrapper" data-y="220" data-h="60">const x = 1;</div>' +
      '<div id="clipped-diagram" class="vb-diagram-container" data-y="290" data-h="60">diagram</div>';
    const el = await renderCard({ summaryHtml: html });
    const card = el.querySelector<HTMLElement>('.post-card')!;
    const clampBox = card.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;

    expect(clampBox.querySelector('#clipped-code-wrapper')?.getAttribute('tabindex')).toBe('-1');
    expect(clampBox.querySelector('#clipped-diagram')?.getAttribute('tabindex')).toBe('-1');
    const tabbableIds = getSequentialTabbables(card).map((node) => node.id);
    expect(tabbableIds).not.toContain('clipped-code-wrapper');
    expect(tabbableIds).not.toContain('clipped-diagram');

    geometry.scrollHeight = 96;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });

    expect(clampBox.querySelector('#clipped-code-wrapper')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('#clipped-diagram')?.getAttribute('tabindex')).toBeNull();
  });
});
