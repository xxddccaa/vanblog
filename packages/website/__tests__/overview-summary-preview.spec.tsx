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
  '<p><a href="/visible-summary-link" data-y="20">Visible summary link</a></p>' +
  Array.from({ length: 24 }, (_, i) => `<p>Row ${i + 1} content line</p>`).join('') +
  '<p><a href="/clipped-summary-link" data-y="500">Clipped summary link</a></p>' +
  '<p><a href="/custom-tabindex-link" data-y="560" tabindex="0">Custom tabindex link</a></p>';

const SHORT_SUMMARY_HTML =
  '<p><a href="/short-visible-link" data-y="20">Short summary link</a></p><p>Short body</p>';

function makeRect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    left: 0,
    right: 320,
    top,
    bottom: top + height,
    width: 320,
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
        return makeRect(100, geometry.clientHeight);
      }
      if (this.closest('[data-vb-summary-clamp]') && this.tagName === 'A') {
        const offset = Number(this.getAttribute('data-y') || '0');
        return makeRect(100 + offset, 20);
      }
      if (this.classList.contains('vb-stretched-link')) {
        return makeRect(10, 24);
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

  function mountCard(props: Partial<React.ComponentProps<typeof OverviewPostCard>>) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  async function renderCard(props: Partial<React.ComponentProps<typeof OverviewPostCard>>) {
    if (!root) mountCard(props);
    await act(async () => {
      root!.render(<OverviewPostCard {...baseProps} {...props} />);
    });
    return container!;
  }

  it('produces effective 1px borders in light, dark, featured, and flat modes from globals.css rules', () => {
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
    style.textContent = `${globalsCss.replaceAll('var(--vb-color-border-rgb)', '148 163 184').replaceAll('var(--vb-color-accent)', '#2563eb')}\n${productionResetCss}`;
    document.head.appendChild(style);

    const html = renderToStaticMarkup(
      <>
        <OverviewPostCard {...baseProps} summaryHtml={SHORT_SUMMARY_HTML} />
        <OverviewPostCard {...baseProps} id={2} variant="featured" summaryHtml={SHORT_SUMMARY_HTML} />
      </>,
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = html;
    const [regularCard, featuredCard] = Array.from(container.querySelectorAll<HTMLElement>('.vb-overview-card'));

    expect(getComputedStyle(regularCard).borderTopStyle).toBe('solid');
    expect(getComputedStyle(regularCard).borderTopWidth).toBe('1px');
    expect(getComputedStyle(regularCard).borderTopColor).not.toBe('rgba(0, 0, 0, 0)');

    document.documentElement.classList.add('dark');
    expect(getComputedStyle(regularCard).borderTopStyle).toBe('solid');
    expect(getComputedStyle(regularCard).borderTopWidth).toBe('1px');
    expect(getComputedStyle(regularCard).borderTopColor).not.toBe('rgba(0, 0, 0, 0)');

    expect(getComputedStyle(featuredCard).borderLeftStyle).toBe('solid');
    expect(getComputedStyle(featuredCard).borderLeftWidth).toBe('2px');
    expect(getComputedStyle(featuredCard).borderLeftColor).toBe('rgb(37, 99, 235)');
    expect(getComputedStyle(featuredCard).borderRightWidth).toBe('1px');

    document.documentElement.dataset.vbElevation = 'flat';
    expect(getComputedStyle(regularCard).borderTopStyle).toBe('solid');
    expect(getComputedStyle(regularCard).borderTopWidth).toBe('1px');
    expect(getComputedStyle(regularCard).boxShadow).toBe('none');
    expect(getComputedStyle(featuredCard).borderLeftWidth).toBe('2px');
  });

  it('shows the fade only when a long summary actually overflows and removes clipped links from Tab order', async () => {
    cleanups.push(installGeometryMock({ clientHeight: 168, scrollHeight: 600 }));
    const el = await renderCard({ summaryHtml: LONG_SUMMARY_HTML });

    const clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(clampBox).not.toBeNull();
    expect(clampBox.getAttribute('data-vb-summary-clamped')).toBe('true');
    expect(clampBox.className).toContain('after:bg-gradient-to-b');

    const visibleLink = clampBox.querySelector<HTMLAnchorElement>('a[href="/visible-summary-link"]')!;
    const clippedLink = clampBox.querySelector<HTMLAnchorElement>('a[href="/clipped-summary-link"]')!;
    const customLink = clampBox.querySelector<HTMLAnchorElement>('a[href="/custom-tabindex-link"]')!;

    expect(visibleLink.getAttribute('tabindex')).toBeNull();
    expect(clippedLink.getAttribute('tabindex')).toBe('-1');
    expect(customLink.getAttribute('tabindex')).toBe('-1');

    clampBox.scrollTop = 493;
    act(() => {
      clippedLink.focus();
    });
    expect(clampBox.scrollTop).toBe(0);
    expect(document.activeElement).not.toBe(clippedLink);
    expect(document.activeElement?.classList.contains('vb-stretched-link')).toBe(true);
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
    });

    clampBox = el.querySelector<HTMLElement>('[data-vb-summary-clamp]')!;
    expect(clampBox.getAttribute('data-vb-summary-clamped')).toBeNull();
    expect(clampBox.className).not.toContain('after:bg-gradient-to-b');
    expect(clampBox.querySelector('a[href="/clipped-summary-link"]')?.getAttribute('tabindex')).toBeNull();
    expect(clampBox.querySelector('a[href="/custom-tabindex-link"]')?.getAttribute('tabindex')).toBe('0');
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
});
