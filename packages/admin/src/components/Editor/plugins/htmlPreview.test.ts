import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import gfm from '@bytemd/plugin-gfm';
import { chromium } from '@playwright/test';
import { syncHtmlPreviewTheme } from '@vanblog/markdown-plugins/html-preview';
import {
  HTML_SANDBOX_HOST_PATH,
  HTML_SANDBOX_HOST_URL,
  HTML_SANDBOX_HOST_VERSION,
  HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL,
  HTML_SANDBOX_RUNNER_PATH,
  HTML_SANDBOX_RUNNER_URL,
  HTML_SANDBOX_RUNNER_VERSION,
  buildHtmlSandboxCacheControl,
  buildHtmlSandboxContentSecurityPolicy,
  buildHtmlSandboxHostContentSecurityPolicy,
  buildHtmlSandboxHostDocument,
  buildHtmlSandboxRunnerDocument,
} from '@vanblog/markdown-plugins/html-sandbox';
import { waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { getProcessor } from 'bytemd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceHoverPlugin } from '../../MarkdownEditor/plugins/sourceHover';
import { configureMarkdownSanitizeSchema } from '../sanitize';
import { htmlPreviewPlugin } from './htmlPreview';

function resolveChromiumExecutablePath(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    typeof chromium.executablePath === 'function' ? chromium.executablePath() : '',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const entries = fs
      .readdirSync(cacheRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
      .sort(
        (a, b) =>
          Number(b.name.replace('chromium-', '')) - Number(a.name.replace('chromium-', '')),
      );
    for (const entry of entries) {
      const linux64 = path.join(cacheRoot, entry.name, 'chrome-linux64', 'chrome');
      if (fs.existsSync(linux64)) return linux64;
      const linux = path.join(cacheRoot, entry.name, 'chrome-linux', 'chrome');
      if (fs.existsSync(linux)) return linux;
    }
  }

  return undefined;
}

const chromiumExecutablePath = resolveChromiumExecutablePath();
const requireBrowserTests =
  process.env.CI === 'true' || process.env.VANBLOG_REQUIRE_BROWSER_TESTS === '1';
const itWithChromium = requireBrowserTests ? it : it.skipIf(!chromiumExecutablePath);

type AdminPreviewPlugin = ReturnType<typeof htmlPreviewPlugin>;

function renderAdminPreviewMarkdown(markdown: string, theme: 'light' | 'dark' = 'light') {
  const plugin = htmlPreviewPlugin(theme, {
    debounceMs: 0,
    persistentOverlay: true,
    lazy: true,
  });
  const html = String(
    getProcessor({
      plugins: [gfm(), plugin, sourceHoverPlugin()],
      remarkRehype: { allowDangerousHtml: true },
      sanitize: configureMarkdownSanitizeSchema,
    }).processSync(markdown),
  );
  return { plugin, html };
}

function createPreviewShell() {
  const previewEl = document.createElement('div');
  previewEl.className = 'bytemd-preview';
  const markdownBody = document.createElement('div');
  markdownBody.className = 'markdown-body';
  previewEl.appendChild(markdownBody);
  document.body.appendChild(previewEl);
  return { previewEl, markdownBody };
}

function findOverlayHost(previewEl: HTMLElement): HTMLElement | null {
  const host = Array.from(previewEl.children).find((child) =>
    child.classList.contains('vb-html-preview-overlay-host'),
  );
  return (host as HTMLElement | undefined) ?? null;
}

function createBytemdSimulator(plugin: AdminPreviewPlugin, markdownBody: HTMLElement) {
  let cleanup: (() => void) | null = null;
  const update = (nextHtml: string, nextPlugin: AdminPreviewPlugin = plugin) => {
    cleanup?.();
    markdownBody.innerHTML = nextHtml;
    const result = nextPlugin.viewerEffect?.({ markdownBody } as any);
    cleanup = typeof result === 'function' ? result : null;
  };
  const unmount = () => {
    cleanup?.();
    cleanup = null;
  };
  return { update, unmount };
}

describe('admin htmlPreviewPlugin AST & sourceHover integration', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects raw HTML forged html-preview attributes without relaxing sanitize.ts', () => {
    const schema = configureMarkdownSanitizeSchema({
      tagNames: ['pre', 'code'],
      protocols: { src: [] },
      attributes: { '*': [] },
    });
    expect(schema.attributes.code).toBeUndefined();

    const markdown = [
      '<pre><code class="language-html-preview" data-vb-html-preview="true" data-vb-html-title="Forged">&lt;script&gt;x()&lt;/script&gt;</code></pre>',
      '',
      '```html-preview title="Real Admin Card"',
      '<div>RealWidget</div>',
      '```',
    ].join('\n');

    const html = String(
      getProcessor({
        plugins: [gfm(), htmlPreviewPlugin('light', { debounceMs: 0 })],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );

    expect(html).not.toContain('data-vb-html-title="Forged"');
    const previewAttrs = html.match(/data-vb-html-preview="true"/g) || [];
    expect(previewAttrs).toHaveLength(1);
    expect(html).toContain('data-vb-html-title="Real Admin Card"');
  });

  it('preserves data-vb-source-start and data-vb-source-end when upgrading preview blocks and preserves pre-fullscreen height', async () => {
    const markdown = [
      '# Title',
      '',
      '```html-preview title="Hoverable Widget"',
      '<div id="w">Hello</div>',
      '```',
    ].join('\n');

    const previewPlugin = htmlPreviewPlugin('light', { debounceMs: 0 });
    const hoverPlugin = sourceHoverPlugin();

    const html = String(
      getProcessor({
        plugins: [gfm(), previewPlugin, hoverPlugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    const preBefore = container.querySelector('pre.vb-html-preview-pre');
    expect(preBefore?.getAttribute('data-vb-source-start')).toBe('3');
    expect(preBefore?.getAttribute('data-vb-source-end')).toBe('5');

    const cleanup = previewPlugin.viewerEffect?.({ markdownBody: container } as any);
    try {
      const card = container.querySelector('.vb-html-preview-card') as HTMLElement;
      expect(card).toBeTruthy();
      expect(document.querySelector('.vb-html-preview-overlay-host')).toBeNull();
      expect(card.getAttribute('data-vb-source-start')).toBe('3');
      expect(card.getAttribute('data-vb-source-end')).toBe('5');

      const iframe = card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      const stage = card.querySelector('.vb-html-preview-stage') as HTMLElement;
      const fsBtn = card.querySelector('button[data-vb-action="fullscreen"]') as HTMLButtonElement;
      const posted: any[] = [];
      const mockHost = {
        postMessage: (m: any, o: string, t?: Transferable[]) => posted.push({ m, o, t }),
      };
      Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: mockHost });

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-boot' },
          source: mockHost as any,
          origin: window.location.origin,
        }),
      );
      const initPort = posted[0].t[0] as MessagePort;
      let token = '';
      initPort.onmessage = (ev: MessageEvent) => {
        token = ev.data?.token || '';
      };
      await waitFor(() => {
        expect(token.length).toBeGreaterThanOrEqual(16);
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-mounted', token },
          source: mockHost as any,
          origin: window.location.origin,
        }),
      );
      const livePort = posted[1].t[0] as MessagePort;
      try {
        livePort.postMessage({ type: 'vb-sandbox-height', height: 260 });
        await waitFor(() => {
          expect(stage.style.height).toBe('260px');
        });

        fsBtn.click();
        livePort.postMessage({ type: 'vb-sandbox-height', height: 950 });
        await Promise.resolve();

        fsBtn.click();
        expect(stage.style.height).toBe('260px');
      } finally {
        initPort.close();
        livePort.close();
      }
    } finally {
      if (typeof cleanup === 'function') {
        cleanup();
      }
    }
  });

  it('passes dark attribute through AST, preserves escaped quoted title, rejects unclosed quotes, and toggles darkAdapt over livePort', async () => {
    const markdown = [
      '\uFEFF```html-preview dark="base" title="Check \\"one dark=off now\\" today"',
      '<div style="background:#fff">Escaped</div>',
      '```',
      '',
      '```html-preview title="Fish &amp; Chips" dark="base"',
      '<div>Ent</div>',
      '```',
      '',
      '```html-preview title="A &rarr; B &copy; 2026 \\&amp;" dark="base"',
      '<div>Ent2</div>',
      '```',
      '',
      '```html-preview title="Unclosed" dark="off',
      '<div>Broken</div>',
      '```',
      '',
      '```html-preview title="Compare dark=off vs auto" dark="invert"',
      '<div style="background:#fff">White</div>',
      '```',
    ].join('\n');

    const previewPlugin = htmlPreviewPlugin('dark', { debounceMs: 0 });
    const html = String(
      getProcessor({
        plugins: [gfm(), previewPlugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );
    expect(html).toContain('data-vb-html-title="Check &#x22;one dark=off now&#x22; today"');
    expect(html).toContain('data-vb-html-title="Fish &#x26; Chips"');
    expect(html).toContain('data-vb-html-title="A → B © 2026 &#x26;amp;"');
    expect(html).not.toContain('&amp;amp;');
    expect(html).toContain('data-vb-html-dark="base"');
    expect(html).not.toContain('data-vb-html-dark="off"');
    expect(html).toContain('data-vb-html-title="Compare dark=off vs auto"');
    expect(html).toContain('data-vb-html-dark="invert"');

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    const cleanup = previewPlugin.viewerEffect?.({ markdownBody: container } as any);
    try {
      const cards = container.querySelectorAll('.vb-html-preview-card');
      const card = cards[cards.length - 1] as HTMLElement;
      const darkBtn = card.querySelector('button[data-vb-action="dark-adapt"]') as HTMLButtonElement;
      const iframe = card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      expect(darkBtn.hidden).toBe(false);

      const posted: any[] = [];
      const mockHost = {
        postMessage: (m: any, o: string, t?: Transferable[]) => posted.push({ m, o, t }),
      };
      Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: mockHost });

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-boot' },
          source: mockHost as any,
          origin: window.location.origin,
        }),
      );
      const initPort = posted[0].t[0] as MessagePort;
      let renderPayload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        renderPayload = ev.data;
      };
      await waitFor(() => {
        expect(renderPayload?.darkAdapt).toBe('invert');
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-mounted', token: renderPayload.token },
          source: mockHost as any,
          origin: window.location.origin,
        }),
      );
      const livePort = posted[1].t[0] as MessagePort;
      const liveReceived: any[] = [];
      livePort.onmessage = (ev: MessageEvent) => {
        liveReceived.push(ev.data);
      };

      try {
        livePort.postMessage({
          type: 'vb-sandbox-adapt-state',
          effectiveAdapt: 'invert',
          autoDetected: true,
        });
        await waitFor(() => {
          expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
        });
        darkBtn.click();
        await waitFor(() => {
          expect(
            liveReceived.some((m) => m.type === 'vb-sandbox-theme' && m.darkAdapt === 'off'),
          ).toBe(true);
        });
      } finally {
        initPort.close();
        livePort.close();
      }
    } finally {
      if (typeof cleanup === 'function') {
        cleanup();
      }
    }
  });
});

describe('admin htmlPreviewPlugin persistent overlay', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reuses unchanged iframe blocks across ByteMD cleanups and recycles edited blocks after the grace period', async () => {
    const markdown = [
      '# Doc',
      '',
      'Intro paragraph',
      '',
      '```html-preview title="One"',
      '<div id="one">One</div>',
      '```',
      '',
      '```html-preview title="Two"',
      '<div id="two">Two</div>',
      '```',
      '',
      '```html-preview title="Three"',
      '<div id="three">Three</div>',
      '```',
      '',
      'Tail paragraph',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    const removedNodes: Node[] = [];
    const removalObserver = new MutationObserver((records) => {
      records.forEach((record) => {
        record.removedNodes.forEach((node) => removedNodes.push(node));
      });
    });
    removalObserver.observe(document.body, { childList: true, subtree: true });
    const wasDetached = (target: Node) =>
      removedNodes.some((node) => node === target || (node as Element).contains?.(target));

    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl);
      expect(host).toBeTruthy();
      expect(host?.parentElement).toBe(previewEl);
      expect(markdownBody.querySelectorAll('pre.vb-html-preview-pre')).toHaveLength(0);

      const slots = Array.from(markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'));
      expect(slots).toHaveLength(3);
      const initialKeys = slots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      expect(new Set(initialKeys).size).toBe(3);
      slots.forEach((slot) => {
        expect(slot.getAttribute('data-vb-source-start')).toBeTruthy();
        expect(slot.getAttribute('data-vb-source-end')).toBeTruthy();
      });

      const cards = Array.from(host!.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(cards).toHaveLength(3);
      cards.forEach((card) => {
        expect(card.getAttribute('data-vb-source-start')).toBeTruthy();
        expect(card.getAttribute('data-vb-source-end')).toBeTruthy();
      });
      const iframes = cards.map(
        (card) => card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement,
      );
      iframes.forEach((iframe) => expect(document.contains(iframe)).toBe(true));
      const [firstIframe, secondIframe, thirdIframe] = iframes;
      const [firstCard, secondCard, thirdCard] = cards;

      const createSpy = vi.spyOn(document, 'createElement');
      const createdIframeCount = () =>
        createSpy.mock.calls.filter(([tagName]) => tagName === 'iframe').length;

      const textChanged = renderAdminPreviewMarkdown(
        markdown.replace('Intro paragraph', 'Intro paragraph updated'),
      );
      createSpy.mockClear();
      simulator.update(textChanged.html, plugin);
      expect(createdIframeCount()).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(wasDetached(firstIframe)).toBe(false);
      expect(wasDetached(secondIframe)).toBe(false);
      expect(wasDetached(thirdIframe)).toBe(false);

      const hostAfterText = findOverlayHost(previewEl)!;
      const cardsAfterText = Array.from(
        hostAfterText.querySelectorAll<HTMLElement>('.vb-html-preview-card'),
      );
      expect(cardsAfterText).toHaveLength(3);
      expect(cardsAfterText[0]).toBe(firstCard);
      expect(cardsAfterText[1]).toBe(secondCard);
      expect(cardsAfterText[2]).toBe(thirdCard);
      expect(cardsAfterText[0].querySelector('iframe.vb-html-preview-iframe')).toBe(firstIframe);
      expect(cardsAfterText[1].querySelector('iframe.vb-html-preview-iframe')).toBe(secondIframe);
      expect(cardsAfterText[2].querySelector('iframe.vb-html-preview-iframe')).toBe(thirdIframe);
      const keysAfterText = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      ).map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      expect(keysAfterText).toEqual(initialKeys);

      const edited = renderAdminPreviewMarkdown(
        markdown
          .replace('Intro paragraph', 'Intro paragraph updated')
          .replace('<div id="three">Three</div>', '<div id="three">Three edited</div>'),
      );
      createSpy.mockClear();
      simulator.update(edited.html, plugin);
      expect(createdIframeCount()).toBe(1);

      const slotsAfterEdit = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      );
      const editedKeys = slotsAfterEdit.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      expect(editedKeys[0]).toBe(initialKeys[0]);
      expect(editedKeys[1]).toBe(initialKeys[1]);
      expect(editedKeys[2]).not.toBe(initialKeys[2]);

      const hostAfterEdit = findOverlayHost(previewEl)!;
      expect(hostAfterEdit).toBe(hostAfterText);
      expect(hostAfterEdit.querySelectorAll('.vb-html-preview-card')).toHaveLength(4);
      const newThirdCard = hostAfterEdit.lastElementChild as HTMLElement;
      expect(newThirdCard.classList.contains('vb-html-preview-card')).toBe(true);
      expect(newThirdCard).not.toBe(thirdCard);
      const newThirdIframe = newThirdCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;
      expect(newThirdIframe).not.toBe(thirdIframe);
      expect(document.contains(newThirdIframe)).toBe(true);
      expect(document.contains(firstIframe)).toBe(true);
      expect(document.contains(secondIframe)).toBe(true);

      await waitFor(() => {
        expect(hostAfterEdit.contains(thirdCard)).toBe(false);
      });
      expect(document.contains(thirdIframe)).toBe(false);
      expect(hostAfterEdit.querySelectorAll('.vb-html-preview-card')).toHaveLength(3);
      expect(hostAfterEdit.children[0]).toBe(firstCard);
      expect(hostAfterEdit.children[1]).toBe(secondCard);
      expect(document.contains(firstIframe)).toBe(true);
      expect(document.contains(secondIframe)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(wasDetached(firstIframe)).toBe(false);
      expect(wasDetached(secondIframe)).toBe(false);
    } finally {
      removalObserver.disconnect();
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('keeps identical html-preview blocks isolated by occurrence key', async () => {
    const markdown = [
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
      '',
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const slots = Array.from(markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'));
      expect(slots).toHaveLength(2);
      const keys = slots.map((slot) => slot.getAttribute('data-vb-html-slot-key') || '');
      expect(keys[0]).not.toBe(keys[1]);
      expect(keys[0].split('#')[0]).toBe(keys[1].split('#')[0]);
      expect(keys[0].endsWith('#0')).toBe(true);
      expect(keys[1].endsWith('#1')).toBe(true);

      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      const iframes = cards.map(
        (card) => card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement,
      );
      expect(cards).toHaveLength(2);
      expect(iframes[0]).not.toBe(iframes[1]);
      expect(cards[0].querySelector('.vb-html-preview-title')?.textContent).toBe('Dup');
      expect(cards[1].querySelector('.vb-html-preview-title')?.textContent).toBe('Dup');

      const edited = renderAdminPreviewMarkdown(
        [
          '```html-preview title="Dup"',
          '<div>Same</div>',
          '```',
          '',
          '```html-preview title="Dup"',
          '<div>Changed</div>',
          '```',
        ].join('\n'),
      );
      simulator.update(edited.html, plugin);
      const slotsAfterEdit = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      );
      expect(slotsAfterEdit[0].getAttribute('data-vb-html-slot-key')).toBe(keys[0]);
      expect(slotsAfterEdit[1].getAttribute('data-vb-html-slot-key')).not.toBe(keys[1]);

      const hostAfterEdit = findOverlayHost(previewEl)!;
      await waitFor(() => {
        expect(hostAfterEdit.querySelectorAll('.vb-html-preview-card')).toHaveLength(2);
      });
      const remainingIframes = Array.from(
        hostAfterEdit.querySelectorAll<HTMLIFrameElement>('iframe.vb-html-preview-iframe'),
      );
      expect(remainingIframes).toHaveLength(2);
      expect(remainingIframes[0]).toBe(iframes[0]);
      expect(remainingIframes[1]).not.toBe(iframes[1]);
      expect(remainingIframes[1]).not.toBe(iframes[0]);
      expect(document.contains(iframes[0])).toBe(true);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('updates reused cards in place through setTheme when the theme changes', async () => {
    const markdown = [
      '```html-preview title="Light One"',
      '<div>One</div>',
      '```',
      '',
      '```html-preview title="Light Two"',
      '<div>Two</div>',
      '```',
    ].join('\n');
    const light = renderAdminPreviewMarkdown(markdown, 'light');
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(light.plugin, markdownBody);
    try {
      simulator.update(light.html);
      const host = findOverlayHost(previewEl)!;
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      const iframes = cards.map(
        (card) => card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement,
      );
      cards.forEach((card) => {
        const darkAdaptBtn = card.querySelector(
          'button[data-vb-action="dark-adapt"]',
        ) as HTMLButtonElement;
        expect(darkAdaptBtn.hidden).toBe(true);
      });

      const createSpy = vi.spyOn(document, 'createElement');
      const createdIframes = () =>
        createSpy.mock.calls.filter(([tagName]) => tagName === 'iframe').length;
      syncHtmlPreviewTheme(markdownBody, 'dark');
      expect(createdIframes()).toBe(0);
      cards.forEach((card) => {
        const darkAdaptBtn = card.querySelector(
          'button[data-vb-action="dark-adapt"]',
        ) as HTMLButtonElement;
        expect(darkAdaptBtn.hidden).toBe(false);
      });

      createSpy.mockClear();
      const dark = renderAdminPreviewMarkdown(markdown, 'dark');
      simulator.update(dark.html, dark.plugin);
      expect(createdIframes()).toBe(0);
      const cardsAfterUpdate = Array.from(
        findOverlayHost(previewEl)!.querySelectorAll<HTMLElement>('.vb-html-preview-card'),
      );
      expect(cardsAfterUpdate).toEqual(cards);
      cardsAfterUpdate.forEach((card, index) => {
        expect(card.querySelector('iframe.vb-html-preview-iframe')).toBe(iframes[index]);
        const darkAdaptBtn = card.querySelector(
          'button[data-vb-action="dark-adapt"]',
        ) as HTMLButtonElement;
        expect(darkAdaptBtn.hidden).toBe(false);
      });
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('destroys overlay cards, observers and listeners when the editor unmounts', async () => {
    const markdown = [
      '```html-preview title="One"',
      '<div>One</div>',
      '```',
      '',
      '```html-preview title="Two"',
      '<div>Two</div>',
      '```',
      '',
      '```html-preview title="Three"',
      '<div>Three</div>',
      '```',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    const observedTargets: Array<Set<Element>> = [];
    let disconnectCount = 0;
    class MockResizeObserver {
      observed = new Set<Element>();
      constructor(_callback: ResizeObserverCallback) {
        observedTargets.push(this.observed);
      }
      observe(target: Element) {
        this.observed.add(target);
      }
      unobserve(target: Element) {
        this.observed.delete(target);
      }
      disconnect() {
        disconnectCount += 1;
        this.observed.clear();
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const cards = Array.from(host.querySelectorAll('.vb-html-preview-card'));
      expect(cards).toHaveLength(3);
      expect(observedTargets).toHaveLength(1);
      expect(observedTargets[0].has(previewEl)).toBe(true);
      expect(observedTargets[0].has(markdownBody)).toBe(true);
      cards.forEach((card) => expect(observedTargets[0].has(card)).toBe(true));

      previewEl.remove();
      simulator.unmount();
      expect(disconnectCount).toBeGreaterThanOrEqual(1);
      expect(observedTargets[0].size).toBe(0);
      expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(0);
      expect(previewEl.querySelector('.vb-html-preview-overlay-host')).toBeNull();
      expect(document.querySelector('.vb-html-preview-card')).toBeNull();

      const second = createPreviewShell();
      const secondSimulator = createBytemdSimulator(plugin, second.markdownBody);
      secondSimulator.update(html);
      const secondHost = findOverlayHost(second.previewEl)!;
      expect(secondHost.querySelectorAll('.vb-html-preview-card')).toHaveLength(3);
      secondSimulator.unmount();
      second.previewEl.remove();
      await waitFor(() => {
        expect(secondHost.querySelectorAll('.vb-html-preview-card')).toHaveLength(0);
        expect(second.previewEl.querySelector('.vb-html-preview-overlay-host')).toBeNull();
      });
      expect(disconnectCount).toBeGreaterThanOrEqual(2);
      expect(observedTargets[1].size).toBe(0);

      const addedMessageListeners = addSpy.mock.calls.filter(([type]) => type === 'message').length;
      const removedMessageListeners = removeSpy.mock.calls.filter(
        ([type]) => type === 'message',
      ).length;
      expect(addedMessageListeners).toBeGreaterThanOrEqual(6);
      expect(removedMessageListeners).toBe(addedMessageListeners);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('aligns overlay cards to their slots and syncs slot height unless fullscreen', async () => {
    const markdown = [
      '```html-preview title="First"',
      '<div>First</div>',
      '```',
      '',
      '```html-preview title="Second"',
      '<div>Second</div>',
      '```',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    const resizeCallbacks: Array<() => void> = [];
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(() => callback([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const slots = Array.from(markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'));
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      const makeRect = (top: number, left: number, width: number, height = 100): DOMRect =>
        ({
          top,
          left,
          width,
          height,
          right: left + width,
          bottom: top + height,
          x: left,
          y: top,
          toJSON: () => ({}),
        }) as DOMRect;

      previewEl.getBoundingClientRect = () => makeRect(0, 0, 600, 800);
      previewEl.scrollTop = 40;
      previewEl.scrollLeft = 12;
      slots[0].getBoundingClientRect = () => makeRect(120, 30, 480, 300);
      slots[1].getBoundingClientRect = () => makeRect(460, 30, 480, 300);
      const heights = new Map<HTMLElement, number>([
        [cards[0], 260],
        [cards[1], 310],
      ]);
      cards.forEach((card) => {
        Object.defineProperty(card, 'offsetHeight', {
          configurable: true,
          get: () => heights.get(card) ?? 0,
        });
      });

      resizeCallbacks.forEach((callback) => callback());
      await waitFor(() => {
        expect(cards[0].style.top).toBe('160px');
        expect(cards[0].style.left).toBe('42px');
        expect(cards[0].style.width).toBe('480px');
        expect(slots[0].style.height).toBe('260px');
        expect(cards[1].style.top).toBe('500px');
        expect(slots[1].style.height).toBe('310px');
      });

      const fullscreenBtn = cards[0].querySelector(
        'button[data-vb-action="fullscreen"]',
      ) as HTMLButtonElement;
      heights.set(cards[0], 900);
      fullscreenBtn.click();
      expect(cards[0].classList.contains('vb-html-preview-card--fullscreen')).toBe(true);
      resizeCallbacks.forEach((callback) => callback());
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(slots[0].style.height).toBe('260px');
      expect(cards[0].style.top).toBe('160px');
      fullscreenBtn.click();
      expect(cards[0].classList.contains('vb-html-preview-card--fullscreen')).toBe(false);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('preserves the later duplicate card, iframe and preview state when the earlier duplicate is edited', async () => {
    const markdown = [
      'Intro paragraph',
      '',
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
      '',
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
      '',
      'Tail paragraph',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const slots = Array.from(markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'));
      expect(slots).toHaveLength(2);
      const originalKeys = slots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      const [firstCard, secondCard] = cards;
      const firstIframe = firstCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;
      const secondIframe = secondCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;

      const firstSourceBtn = firstCard.querySelector(
        'button[data-vb-action="source"]',
      ) as HTMLButtonElement;
      firstSourceBtn.click();
      expect(firstCard.getAttribute('data-vb-html-mode')).toBe('source');

      const edited = renderAdminPreviewMarkdown(
        markdown.replace('<div>Same</div>', '<div>First Edited</div>'),
      );
      simulator.update(edited.html, plugin);

      const slotsAfterEdit = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      );
      expect(slotsAfterEdit).toHaveLength(2);
      expect(slotsAfterEdit[0].getAttribute('data-vb-html-slot-key')).not.toBe(originalKeys[0]);
      expect(slotsAfterEdit[1].getAttribute('data-vb-html-slot-key')).toBe(originalKeys[1]);

      expect(document.contains(firstCard)).toBe(true);
      expect(firstCard.hidden).toBe(true);
      expect(firstCard.hasAttribute('inert')).toBe(true);
      expect(firstCard.style.pointerEvents).toBe('none');
      expect(firstSourceBtn.disabled).toBe(true);

      expect(secondCard.hidden).toBe(false);
      expect(secondCard.hasAttribute('inert')).toBe(false);
      expect(secondCard.getAttribute('data-vb-html-mode')).toBe('preview');
      expect(secondCard.querySelector('iframe.vb-html-preview-iframe')).toBe(secondIframe);
      expect(document.contains(secondIframe)).toBe(true);
      const secondSourceBtn = secondCard.querySelector(
        'button[data-vb-action="source"]',
      ) as HTMLButtonElement;
      expect(secondSourceBtn.textContent).toBe('查看源码');

      const cardsAfterEdit = Array.from(
        host.querySelectorAll<HTMLElement>('.vb-html-preview-card'),
      );
      expect(cardsAfterEdit).toHaveLength(3);
      const newFirstCard = cardsAfterEdit.find(
        (card) => card !== firstCard && card !== secondCard,
      )!;
      expect(newFirstCard.hidden).toBe(false);
      const newFirstIframe = newFirstCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;
      expect(newFirstIframe).not.toBe(firstIframe);
      expect(newFirstIframe).not.toBe(secondIframe);

      await waitFor(() => {
        expect(document.contains(firstCard)).toBe(false);
        expect(document.contains(firstIframe)).toBe(false);
      });
      expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(2);
      expect(document.contains(secondCard)).toBe(true);
      expect(document.contains(secondIframe)).toBe(true);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('preserves the later duplicate iframe when the earlier duplicate is deleted', async () => {
    const markdown = [
      'Intro paragraph',
      '',
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
      '',
      '```html-preview title="Dup"',
      '<div>Same</div>',
      '```',
      '',
      'Tail paragraph',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const slots = Array.from(markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'));
      const originalKeys = slots.map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      const [firstCard, secondCard] = cards;
      const secondIframe = secondCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;

      const deleted = renderAdminPreviewMarkdown(
        [
          'Intro paragraph',
          '',
          '```html-preview title="Dup"',
          '<div>Same</div>',
          '```',
          '',
          'Tail paragraph',
        ].join('\n'),
      );
      simulator.update(deleted.html, plugin);

      const slotsAfterDelete = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      );
      expect(slotsAfterDelete).toHaveLength(1);
      expect(slotsAfterDelete[0].getAttribute('data-vb-html-slot-key')).toBe(originalKeys[1]);
      expect(secondCard.hidden).toBe(false);
      expect(secondCard.hasAttribute('inert')).toBe(false);
      expect(secondCard.getAttribute('data-vb-html-mode')).toBe('preview');
      expect(secondCard.querySelector('iframe.vb-html-preview-iframe')).toBe(secondIframe);
      expect(firstCard.hidden).toBe(true);
      expect(firstCard.hasAttribute('inert')).toBe(true);

      await waitFor(() => {
        expect(document.contains(firstCard)).toBe(false);
      });
      expect(document.contains(secondCard)).toBe(true);
      expect(document.contains(secondIframe)).toBe(true);
      expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(1);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('hides cards inside closed details and gates mounting, interactivity and tab order on slot visibility', async () => {
    const markdown = [
      '<details>',
      '<summary>Toggle</summary>',
      '',
      '```html-preview title="Folded"',
      '<div>Folded</div>',
      '```',
      '',
      '</details>',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    const createSpy = vi.spyOn(document, 'createElement');
    const createdIframeCount = () =>
      createSpy.mock.calls.filter(([tagName]) => tagName === 'iframe').length;
    try {
      simulator.update(html);
      const details = markdownBody.querySelector('details') as HTMLDetailsElement;
      const slot = markdownBody.querySelector('.vb-html-preview-slot') as HTMLElement;
      const host = findOverlayHost(previewEl)!;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const actionButtons = Array.from(card.querySelectorAll<HTMLButtonElement>('button'));
      expect(actionButtons.length).toBeGreaterThan(0);
      expect(details.open).toBe(false);
      expect(slot.tabIndex).toBe(-1);
      expect(card.hidden).toBe(true);
      expect(card.getAttribute('aria-hidden')).toBe('true');
      expect(card.hasAttribute('inert')).toBe(true);
      expect(card.style.pointerEvents).toBe('none');
      actionButtons.forEach((button) => expect(button.disabled).toBe(true));
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBeNull();
      expect(createdIframeCount()).toBe(0);

      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      await waitFor(() => {
        expect(card.hidden).toBe(false);
        expect(card.hasAttribute('inert')).toBe(false);
        expect(slot.tabIndex).toBe(0);
        expect(card.querySelector('iframe.vb-html-preview-iframe')).not.toBeNull();
      });
      actionButtons.forEach((button) => expect(button.disabled).toBe(false));
      const iframe = card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      expect(createdIframeCount()).toBe(1);

      details.open = false;
      details.dispatchEvent(new Event('toggle'));
      await waitFor(() => {
        expect(card.hidden).toBe(true);
        expect(card.hasAttribute('inert')).toBe(true);
        expect(slot.tabIndex).toBe(-1);
      });
      actionButtons.forEach((button) => expect(button.disabled).toBe(true));
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBe(iframe);
      expect(card.contains(iframe)).toBe(true);
      expect(document.contains(iframe)).toBe(true);

      createSpy.mockClear();
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      await waitFor(() => {
        expect(card.hidden).toBe(false);
        expect(slot.tabIndex).toBe(0);
      });
      expect(createdIframeCount()).toBe(0);
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBe(iframe);
      expect(document.contains(iframe)).toBe(true);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('hides unclaimed cards during the release grace period so replacement content is immediately interactive', async () => {
    const firstMarkdown = [
      '```html-preview title="First"',
      '<div>First</div>',
      '```',
      '',
      'Tail paragraph',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(firstMarkdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const oldCard = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const oldIframe = oldCard.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      expect(document.contains(oldCard)).toBe(true);

      const replacement = renderAdminPreviewMarkdown(
        ['[Fresh Link](#fresh)', '', 'Tail paragraph'].join('\n'),
      );
      simulator.update(replacement.html, plugin);

      expect(document.contains(oldCard)).toBe(true);
      expect(oldCard.hidden).toBe(true);
      expect(oldCard.getAttribute('aria-hidden')).toBe('true');
      expect(oldCard.hasAttribute('inert')).toBe(true);
      expect(oldCard.style.pointerEvents).toBe('none');
      const oldButtons = Array.from(oldCard.querySelectorAll<HTMLButtonElement>('button'));
      oldButtons.forEach((button) => expect(button.disabled).toBe(true));

      const link = markdownBody.querySelector('a') as HTMLAnchorElement;
      expect(link).toBeTruthy();
      expect(link.getAttribute('href')).toBe('#fresh');
      let clicked = 0;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        clicked += 1;
      });
      link.click();
      expect(clicked).toBe(1);

      await waitFor(() => {
        expect(document.contains(oldCard)).toBe(false);
        expect(document.contains(oldIframe)).toBe(false);
      });
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('restores logical Tab order through overlay preview controls and iframe guards without moving the iframe', async () => {
    const user = userEvent.setup();
    const markdown = [
      '[Link A](#a)',
      '',
      '```html-preview title="Focus"',
      '<div>Focus</div>',
      '```',
      '',
      '[Link B](#b)',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const links = Array.from(markdownBody.querySelectorAll<HTMLAnchorElement>('a'));
      const [linkA, linkB] = links;
      const slot = markdownBody.querySelector('.vb-html-preview-slot') as HTMLElement;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const iframe = card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      const beforeGuard = card.querySelector('[data-vb-focus-guard="before"]') as HTMLElement;
      const afterGuard = card.querySelector('[data-vb-focus-guard="after"]') as HTMLElement;
      const controls = ['source', 'copy', 'reset', 'fullscreen'].map(
        (action) => card.querySelector(`button[data-vb-action="${action}"]`) as HTMLButtonElement,
      );
      expect(links).toHaveLength(2);
      expect(slot.tabIndex).toBe(0);
      controls.forEach((control) => {
        expect(control).toBeTruthy();
        expect(control.tabIndex).toBe(-1);
      });
      expect(iframe.tabIndex).toBe(-1);
      expect(beforeGuard.tabIndex).toBe(-1);
      expect(afterGuard.tabIndex).toBe(-1);
      const iframeParent = iframe.parentElement;

      linkA.focus();
      await user.tab();
      expect(document.activeElement).toBe(controls[0]);
      for (let index = 1; index < controls.length; index += 1) {
        await user.tab();
        expect(document.activeElement).toBe(controls[index]);
      }
      await user.tab();
      expect(document.activeElement).toBe(iframe);
      expect(beforeGuard.tabIndex).toBe(0);
      expect(afterGuard.tabIndex).toBe(0);
      await user.tab();
      expect(document.activeElement).toBe(linkB);
      expect(iframe.tabIndex).toBe(-1);
      expect(beforeGuard.tabIndex).toBe(-1);
      expect(afterGuard.tabIndex).toBe(-1);

      await user.tab({ shift: true });
      expect(document.activeElement).toBe(iframe);
      expect(beforeGuard.tabIndex).toBe(0);
      expect(afterGuard.tabIndex).toBe(0);
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(controls[controls.length - 1]);
      for (let index = controls.length - 2; index >= 0; index -= 1) {
        await user.tab({ shift: true });
        expect(document.activeElement).toBe(controls[index]);
      }
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(linkA);

      expect(iframe.parentElement).toBe(iframeParent);
      expect(card.contains(iframe)).toBe(true);
      expect(document.contains(iframe)).toBe(true);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('preserves unchanged titled-blockquote card and handles equal-count delete-first/keep-middle/add-end edits', async () => {
    const { previewEl, markdownBody } = createPreviewShell();
    const initialPlugin = htmlPreviewPlugin('light', {
      debounceMs: 0,
      persistentOverlay: true,
      lazy: true,
    });
    const simulator = createBytemdSimulator(initialPlugin, markdownBody);
    try {
      const titledQuotes = [
        '## Quote A',
        '',
        '> ```html-preview title="Dup"',
        '> <div>Same</div>',
        '> ```',
        '',
        '## Quote B',
        '',
        '> ```html-preview title="Dup"',
        '> <div>Same</div>',
        '> ```',
      ].join('\n');
      simulator.update(renderAdminPreviewMarkdown(titledQuotes).html, initialPlugin);
      const host = findOverlayHost(previewEl)!;
      let cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      let iframes = cards.map(
        (card) => card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement,
      );
      expect(cards).toHaveLength(2);
      const secondSourceBtn = cards[1].querySelector(
        'button[data-vb-action="source"]',
      ) as HTMLButtonElement;
      secondSourceBtn.click();
      expect(cards[1].getAttribute('data-vb-html-mode')).toBe('source');

      const editedQuotes = titledQuotes.replace(
        '## Quote B\n\n> ```html-preview title="Dup"\n> <div>Same</div>',
        '## Quote B\n\n> ```html-preview title="Dup"\n> <div>Second Edited</div>',
      );
      simulator.update(renderAdminPreviewMarkdown(editedQuotes).html, initialPlugin);
      expect(cards[0].hidden).toBe(false);
      expect(cards[0].getAttribute('data-vb-html-mode')).toBe('preview');
      expect(cards[0].querySelector('iframe.vb-html-preview-iframe')).toBe(iframes[0]);
      expect(cards[1].hidden).toBe(true);

      await waitFor(() => {
        expect(document.contains(cards[1])).toBe(false);
      });

      const equalBefore = [
        'Section A',
        '',
        '```html-preview title="Dup"',
        '<div>ShiftSame</div>',
        '```',
        '',
        'Section B',
        '',
        '```html-preview title="Dup"',
        '<div>ShiftSame</div>',
        '```',
        '',
        'Section C',
      ].join('\n');
      simulator.update(renderAdminPreviewMarkdown(equalBefore).html, initialPlugin);
      await waitFor(() => {
        expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(2);
      });
      cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      iframes = cards.map(
        (card) => card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement,
      );
      const [firstCard, middleCard] = cards;
      const [firstIframe, middleIframe] = iframes;

      const equalAfter = [
        'Section A',
        '',
        'Section B',
        '',
        '```html-preview title="Dup"',
        '<div>ShiftSame</div>',
        '```',
        '',
        'Section C',
        '',
        '```html-preview title="Dup"',
        '<div>ShiftSame</div>',
        '```',
      ].join('\n');
      simulator.update(renderAdminPreviewMarkdown(equalAfter).html, initialPlugin);
      expect(firstCard.hidden).toBe(true);
      expect(middleCard.hidden).toBe(false);
      expect(middleCard.querySelector('iframe.vb-html-preview-iframe')).toBe(middleIframe);

      await waitFor(() => {
        expect(document.contains(firstCard)).toBe(false);
        expect(document.contains(firstIframe)).toBe(false);
      });
      const finalCards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(finalCards).toHaveLength(2);
      expect(finalCards[0]).toBe(middleCard);
      expect(finalCards[1]).not.toBe(firstCard);
      expect(finalCards[1]).not.toBe(middleCard);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('preserves both duplicate instances and their modes when an outside heading is edited to collide', async () => {
    const { previewEl, markdownBody } = createPreviewShell();
    const plugin = htmlPreviewPlugin('light', {
      debounceMs: 0,
      persistentOverlay: true,
      lazy: true,
    });
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      const before = [
        '## Demo draft',
        '',
        '```html-preview title="Dup"',
        '<div>Same</div>',
        '```',
        '',
        'Same paragraph',
        '',
        '## Demo',
        '',
        '```html-preview title="Dup"',
        '<div>Same</div>',
        '```',
        '',
        'Same paragraph',
      ].join('\n');
      simulator.update(renderAdminPreviewMarkdown(before).html, plugin);
      const host = findOverlayHost(previewEl)!;
      const initialKeys = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      ).map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      const [firstCard, secondCard] = Array.from(
        host.querySelectorAll<HTMLElement>('.vb-html-preview-card'),
      );
      const firstIframe = firstCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;
      const secondIframe = secondCard.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;

      const secondSourceBtn = secondCard.querySelector(
        'button[data-vb-action="source"]',
      ) as HTMLButtonElement;
      secondSourceBtn.click();
      expect(secondCard.getAttribute('data-vb-html-mode')).toBe('source');

      const after = before.replace('## Demo draft', '## Demo');
      simulator.update(renderAdminPreviewMarkdown(after).html, plugin);
      const updatedKeys = Array.from(
        markdownBody.querySelectorAll<HTMLElement>('.vb-html-preview-slot'),
      ).map((slot) => slot.getAttribute('data-vb-html-slot-key'));
      expect(updatedKeys).toEqual(initialKeys);
      expect(firstCard.hidden).toBe(false);
      expect(secondCard.hidden).toBe(false);
      expect(firstCard.getAttribute('data-vb-html-mode')).toBe('preview');
      expect(secondCard.getAttribute('data-vb-html-mode')).toBe('source');
      expect(firstCard.querySelector('iframe.vb-html-preview-iframe')).toBe(firstIframe);
      expect(secondCard.querySelector('iframe.vb-html-preview-iframe')).toBe(secondIframe);

      await new Promise((resolve) => setTimeout(resolve, 140));
      expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(2);
      expect(document.contains(firstIframe)).toBe(true);
      expect(document.contains(secondIframe)).toBe(true);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('isolates dark-adapt preference per overlay card instance after deleting an earlier duplicate', async () => {
    const markdownTwo = [
      '```html-preview title="Dup" dark="off"',
      '<div>SameDark</div>',
      '```',
      '',
      '```html-preview title="Dup" dark="off"',
      '<div>SameDark</div>',
      '```',
    ].join('\n');
    const markdownOne = ['```html-preview title="Dup" dark="off"', '<div>SameDark</div>', '```'].join(
      '\n',
    );
    const { plugin, html } = renderAdminPreviewMarkdown(markdownTwo, 'dark');
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const initialCards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(initialCards).toHaveLength(2);
      const survivor = initialCards[1];

      simulator.update(renderAdminPreviewMarkdown(markdownOne, 'dark').html, plugin);
      await waitFor(() => {
        expect(host.querySelectorAll('.vb-html-preview-card')).toHaveLength(1);
      });

      const survivorDarkBtn = survivor.querySelector(
        'button[data-vb-action="dark-adapt"]',
      ) as HTMLButtonElement;
      expect(survivorDarkBtn.hidden).toBe(false);
      survivorDarkBtn.click();
      expect(survivorDarkBtn.getAttribute('aria-pressed')).toBe('true');

      simulator.update(renderAdminPreviewMarkdown(markdownTwo, 'dark').html, plugin);
      const afterAppend = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(afterAppend).toHaveLength(2);
      const appended = afterAppend.find((card) => card !== survivor)!;
      const appendedDarkBtn = appended.querySelector(
        'button[data-vb-action="dark-adapt"]',
      ) as HTMLButtonElement;
      expect(appendedDarkBtn.getAttribute('aria-pressed')).toBe('false');
      expect(survivorDarkBtn.getAttribute('aria-pressed')).toBe('true');

      const appendedIframe = appended.querySelector(
        'iframe.vb-html-preview-iframe',
      ) as HTMLIFrameElement;
      const posted: any[] = [];
      const mockHost = {
        postMessage: (m: any, o: string, t?: Transferable[]) => posted.push({ m, o, t }),
      };
      Object.defineProperty(appendedIframe, 'contentWindow', {
        configurable: true,
        value: mockHost,
      });
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'vb-sandbox-boot' },
          source: mockHost as any,
          origin: window.location.origin,
        }),
      );
      const initPort = posted[0].t[0] as MessagePort;
      try {
        let renderPayload: any = null;
        initPort.onmessage = (ev: MessageEvent) => {
          renderPayload = ev.data;
        };
        await waitFor(() => {
          expect(renderPayload?.type).toBe('vb-sandbox-render');
        });
        expect(renderPayload.darkAdapt).toBe('off');
      } finally {
        initPort.close();
      }
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('re-evaluates overlay slot visibility on relayout when a hidden parent container becomes visible', async () => {
    const markdown = ['```html-preview title="DeferredParent"', '<div>Wake</div>', '```'].join(
      '\n',
    );
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const wrap = document.createElement('div');
    wrap.style.display = 'none';
    const previewEl = document.createElement('div');
    previewEl.className = 'bytemd-preview';
    const markdownBody = document.createElement('div');
    markdownBody.className = 'markdown-body';
    previewEl.appendChild(markdownBody);
    wrap.appendChild(previewEl);
    document.body.appendChild(wrap);

    const resizeCallbacks: Array<() => void> = [];
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(() => callback([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const slot = markdownBody.querySelector('.vb-html-preview-slot') as HTMLElement;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      expect(slot.tabIndex).toBe(-1);
      expect(card.hidden).toBe(true);
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBeNull();

      wrap.style.display = 'block';
      resizeCallbacks.forEach((callback) => callback());
      await waitFor(() => {
        expect(slot.tabIndex).toBe(0);
        expect(card.hidden).toBe(false);
        expect(card.querySelector('iframe.vb-html-preview-iframe')).not.toBeNull();
      });
    } finally {
      wrap.remove();
      simulator.unmount();
    }
  });

  itWithChromium(
    'routes keyboard Tab/Shift+Tab through a real sandboxed iframe and wakes hidden overlay cards in Chromium',
    async () => {
      if (!chromiumExecutablePath) {
        throw new Error(
          'Chromium executable is required when CI=true or VANBLOG_REQUIRE_BROWSER_TESTS=1.',
        );
      }
      const esmDir = path.resolve(__dirname, '../../../../../markdown-plugins/dist/esm');
      const cssPath = path.resolve(__dirname, '../../../style/html-preview.css');
      const sandboxHostHtml = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;}</style></head><body><script>
        let inner = null;
        let activeToken = '';
        let livePort = null;
        window.addEventListener('message', (event) => {
          if (event.source !== window.parent || event.origin !== window.location.origin) return;
          const data = event.data;
          if (!data || typeof data !== 'object') return;
          if (data.type === 'vb-sandbox-init' && event.ports[0]) {
            const port = event.ports[0];
            port.onmessage = (portEvent) => {
              const msg = portEvent.data;
              if (!msg || msg.type !== 'vb-sandbox-render') return;
              activeToken = msg.token;
              if (inner) inner.remove();
              inner = document.createElement('iframe');
              inner.setAttribute('sandbox', 'allow-scripts');
              inner.style.cssText = 'width:100%;height:120px;border:0;display:block;';
              inner.srcdoc = '<!doctype html><html><body>' + msg.html + '</body></html>';
              inner.addEventListener('load', () => {
                window.parent.postMessage({ type: 'vb-sandbox-mounted', token: activeToken }, window.location.origin);
              }, { once: true });
              document.body.appendChild(inner);
            };
            return;
          }
          if (data.type === 'vb-sandbox-live-init' && data.token === activeToken && event.ports[0]) {
            livePort = event.ports[0];
            livePort.postMessage({ type: 'vb-sandbox-height', height: 180 });
          }
        });
        window.parent.postMessage({ type: 'vb-sandbox-boot' }, window.location.origin);
      </script></body></html>`;

      const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/html-preview.css"></head><body>
        <section id="inline-section">
          <a id="inline-a" href="#ia">Inline A</a>
          <div id="inline-body" class="markdown-body">
            <pre><code data-vb-html-preview="true" data-vb-html-title="Inline">&lt;button id="i1"&gt;I1&lt;/button&gt;&lt;button id="i2"&gt;I2&lt;/button&gt;</code></pre>
          </div>
          <a id="inline-b" href="#ib">Inline B</a>
        </section>
        <section id="overlay-section">
          <div class="bytemd-preview" style="height:500px;overflow:auto;">
            <div id="overlay-body" class="markdown-body">
              <a id="ov-a" href="#oa">Overlay A</a>
              <pre><code data-vb-html-preview="true" data-vb-html-title="Overlay">&lt;button id="s1"&gt;S1&lt;/button&gt;&lt;button id="s2"&gt;S2&lt;/button&gt;</code></pre>
              <a id="ov-b" href="#ob">Overlay B</a>
            </div>
          </div>
          <a id="ov-c" href="#oc">Overlay C</a>
        </section>
        <section id="empty-section">
          <div class="bytemd-preview" style="height:300px;overflow:auto;">
            <div id="empty-body" class="markdown-body">
              <a id="em-a" href="#ea">Empty A</a>
              <pre><code data-vb-html-preview="true" data-vb-html-title="Empty">&lt;p&gt;No buttons&lt;/p&gt;</code></pre>
              <a id="em-b" href="#eb">Empty B</a>
            </div>
          </div>
        </section>
        <section id="two-card-section">
          <div class="bytemd-preview" style="height:640px;overflow:auto;">
            <div id="two-card-body" class="markdown-body">
              <a id="two-start" href="#ts">Two Start</a>
              <pre><code data-vb-html-preview="true" data-vb-html-title="CardA">&lt;button id="a1"&gt;A1&lt;/button&gt;&lt;button id="a2"&gt;A2&lt;/button&gt;</code></pre>
              <a id="two-mid" href="#tm">Two Mid</a>
              <pre><code data-vb-html-preview="true" data-vb-html-title="CardB">&lt;button id="b1"&gt;B1&lt;/button&gt;&lt;button id="b2"&gt;B2&lt;/button&gt;</code></pre>
              <a id="two-end" href="#te">Two End</a>
            </div>
          </div>
        </section>
        <section id="lazy-focus-section">
          <div id="lazy-preview" class="bytemd-preview" style="height:320px;overflow:auto;">
            <div id="lazy-body" class="markdown-body">
              <a id="lazy-start" href="#ls">Lazy Start</a>
              <pre><code data-vb-html-preview="true" data-vb-html-title="LazyA">&lt;button id="la1"&gt;LA1&lt;/button&gt;&lt;button id="la2"&gt;LA2&lt;/button&gt;</code></pre>
              <div style="height:1200px"></div>
              <pre><code data-vb-html-preview="true" data-vb-html-title="LazyB">&lt;button id="lb1"&gt;LB1&lt;/button&gt;&lt;button id="lb2"&gt;LB2&lt;/button&gt;</code></pre>
              <a id="lazy-after-b" href="#lb-after">Lazy After B</a>
            </div>
          </div>
        </section>
        <section id="hidden-parent" style="display:none">
          <div class="bytemd-preview" style="height:300px;overflow:auto;">
            <div id="hidden-body" class="markdown-body">
              <pre><code data-vb-html-preview="true" data-vb-html-title="Hidden">&lt;button id="h1"&gt;H1&lt;/button&gt;</code></pre>
            </div>
          </div>
        </section>
        <script type="module">
          import { enhanceHtmlPreviewBlocks } from '/esm/htmlPreview.js';
          enhanceHtmlPreviewBlocks(document.getElementById('inline-body'), 'light', {
            lazy: false,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          enhanceHtmlPreviewBlocks(document.getElementById('overlay-body'), 'light', {
            persistentOverlay: true,
            lazy: false,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          enhanceHtmlPreviewBlocks(document.getElementById('empty-body'), 'light', {
            persistentOverlay: true,
            lazy: false,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          enhanceHtmlPreviewBlocks(document.getElementById('two-card-body'), 'light', {
            persistentOverlay: true,
            lazy: false,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          enhanceHtmlPreviewBlocks(document.getElementById('lazy-body'), 'light', {
            persistentOverlay: true,
            lazy: true,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          enhanceHtmlPreviewBlocks(document.getElementById('hidden-body'), 'light', {
            persistentOverlay: true,
            lazy: false,
            debounceMs: 0,
            enableSourceAndCopy: true,
          });
          window.__ready = true;
        </script>
      </body></html>`;

      const server = http.createServer((req, res) => {
        const urlPath = (req.url || '/').split('?')[0];
        if (urlPath === '/sandbox/html-host') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(sandboxHostHtml);
          return;
        }
        if (urlPath === '/html-preview.css') {
          res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
          res.end(fs.readFileSync(cssPath));
          return;
        }
        if (urlPath.startsWith('/esm/') && urlPath.endsWith('.js')) {
          const target = path.join(esmDir, path.basename(urlPath));
          if (fs.existsSync(target)) {
            res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
            res.end(fs.readFileSync(target));
            return;
          }
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(pageHtml);
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      const browser = await chromium.launch({ executablePath: chromiumExecutablePath });
      try {
        const page = await browser.newPage();
        await page.goto(baseUrl);
        await page.waitForFunction(() => (window as any).__ready === true);
        await page.waitForFunction(() => {
          const hosts = Array.from(document.querySelectorAll('.vb-html-preview-overlay-host'));
          return hosts.length >= 4 && document.querySelectorAll('iframe.vb-html-preview-iframe').length === 6;
        });
        await page.waitForFunction(() => {
          const frames = Array.from(document.querySelectorAll('iframe.vb-html-preview-iframe'));
          return frames.every((f) => Boolean((f as HTMLIFrameElement).contentDocument?.querySelector('iframe[sandbox="allow-scripts"]')));
        });
        await page.waitForTimeout(200);

        const getInnerFrameForSection = async (sectionId: string) => {
          const frameHandle = await page.$(
            sectionId === 'inline-section'
              ? '#inline-section iframe.vb-html-preview-iframe'
              : `#${sectionId} .vb-html-preview-overlay-host iframe.vb-html-preview-iframe`,
          );
          const hostFrame = await frameHandle!.contentFrame();
          const innerHandle = await hostFrame!.$('iframe[sandbox="allow-scripts"]');
          return (await innerHandle!.contentFrame())!;
        };

        const inlineInner = await getInnerFrameForSection('inline-section');
        const overlayInner = await getInnerFrameForSection('overlay-section');

        const describe = async (innerFrame: typeof overlayInner) => ({
          outer: await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            if (!el) return null;
            if (el.id) return el.id;
            const action = el.getAttribute('data-vb-action');
            if (action) return `action:${action}`;
            return el.tagName;
          }),
          inner: await innerFrame.evaluate(() => document.activeElement?.id || document.activeElement?.tagName),
        });

        // Track iframe parent identity in overlay section to prove the iframe is never moved.
        await page.evaluate(() => {
          const iframe = document.querySelector('#overlay-section .vb-html-preview-overlay-host iframe.vb-html-preview-iframe')!;
          (window as any).__trackedIframe = iframe;
          (window as any).__trackedParent = iframe.parentElement;
        });

        // Inline card baseline: Tab enters the sandboxed controls, and a single Shift+Tab from
        // the trailing link focuses the sandbox's last button directly.
        await page.$eval('#inline-a', (el) => (el as HTMLElement).focus());
        for (let i = 0; i < 5; i += 1) {
          await page.keyboard.press('Tab');
        }
        await page.waitForTimeout(20);
        expect((await describe(inlineInner)).inner).toBe('i1');
        // Exit the nested sandbox iframe via Tab first because programmatic focus() alone does not
        // always reclaim keyboard focus from an opaque-origin frame in Chromium.
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => document.activeElement?.id)).toBe('inline-b');
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect((await describe(inlineInner)).inner).toBe('i2');

        // Overlay card forward Tab: ov-a -> source -> copy -> reset -> fullscreen -> s1 -> s2 -> ov-b -> ov-c.
        await page.$eval('#ov-a', (el) => (el as HTMLElement).focus());
        const forwardTrace = [];
        for (let i = 0; i < 8; i += 1) {
          await page.keyboard.press('Tab');
          await page.waitForTimeout(20);
          forwardTrace.push(await describe(overlayInner));
        }
        expect(forwardTrace).toEqual([
          { outer: 'action:source', inner: 'BODY' },
          { outer: 'action:copy', inner: 'BODY' },
          { outer: 'action:reset', inner: 'BODY' },
          { outer: 'action:fullscreen', inner: 'BODY' },
          { outer: 'IFRAME', inner: 's1' },
          { outer: 'IFRAME', inner: 's2' },
          { outer: 'ov-b', inner: 'BODY' },
          { outer: 'ov-c', inner: 'BODY' },
        ]);

        // Overlay card backward Shift+Tab from ov-b enters s2 in a single keypress, matching inline.
        await page.$eval('#ov-b', (el) => (el as HTMLElement).focus());
        const backwardTrace = [];
        for (let i = 0; i < 7; i += 1) {
          await page.keyboard.press('Shift+Tab');
          await page.waitForTimeout(20);
          backwardTrace.push(await describe(overlayInner));
        }
        expect(backwardTrace).toEqual([
          { outer: 'IFRAME', inner: 's2' },
          { outer: 'IFRAME', inner: 's1' },
          { outer: 'action:fullscreen', inner: 'BODY' },
          { outer: 'action:reset', inner: 'BODY' },
          { outer: 'action:copy', inner: 'BODY' },
          { outer: 'action:source', inner: 'BODY' },
          { outer: 'ov-a', inner: 'BODY' },
        ]);

        // Direct click inside sandbox iframe activates guards for both Shift+Tab and Tab exit.
        await overlayInner.click('#s1');
        await page.waitForTimeout(30);
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect((await describe(overlayInner)).outer).toBe('action:fullscreen');

        await overlayInner.click('#s2');
        await page.waitForTimeout(30);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(20);
        expect((await describe(overlayInner)).outer).toBe('ov-b');

        // Fullscreen mode wraps forward and enters s2 in one Shift+Tab from the source button.
        await page.click('#overlay-section button[data-vb-action="fullscreen"]');
        await page.$eval('#overlay-section button[data-vb-action="fullscreen"]', (el) => (el as HTMLElement).focus());
        const fsTrace = [];
        for (let i = 0; i < 3; i += 1) {
          await page.keyboard.press('Tab');
          await page.waitForTimeout(20);
          fsTrace.push(await describe(overlayInner));
        }
        expect(fsTrace).toEqual([
          { outer: 'IFRAME', inner: 's1' },
          { outer: 'IFRAME', inner: 's2' },
          { outer: 'action:source', inner: 'BODY' },
        ]);
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect(await describe(overlayInner)).toEqual({ outer: 'IFRAME', inner: 's2' });
        await page.click('#overlay-section button[data-vb-action="fullscreen"]');

        // Empty sandbox skips directly both forward and backward.
        await page.$eval('#empty-section button[data-vb-action="fullscreen"]', (el) => (el as HTMLElement).focus());
        await page.keyboard.press('Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => document.activeElement?.id)).toBe('em-b');
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => document.activeElement?.getAttribute('data-vb-action'))).toBe('fullscreen');

        // Direct mouse clicks switching between two opaque-origin sandbox iframes must still exit
        // via the newly focused card's own guards in both directions without moving either iframe.
        const twoCardHandles = await page.$$('#two-card-section .vb-html-preview-overlay-host iframe.vb-html-preview-iframe');
        expect(twoCardHandles).toHaveLength(2);
        const cardAInner = (await (await (await twoCardHandles[0].contentFrame())!.$('iframe[sandbox="allow-scripts"]'))!.contentFrame())!;
        const cardBInner = (await (await (await twoCardHandles[1].contentFrame())!.$('iframe[sandbox="allow-scripts"]'))!.contentFrame())!;
        await page.evaluate(() => {
          const iframes = Array.from(document.querySelectorAll('#two-card-section .vb-html-preview-overlay-host iframe.vb-html-preview-iframe'));
          (window as any).__twoIframes = iframes;
          (window as any).__twoParents = iframes.map((el) => el.parentElement);
        });

        await cardBInner.click('#b1');
        await page.waitForTimeout(20);
        await cardAInner.click('#a2');
        await page.waitForTimeout(20);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => document.activeElement?.id)).toBe('two-mid');

        await cardAInner.click('#a1');
        await page.waitForTimeout(20);
        await cardBInner.click('#b1');
        await page.waitForTimeout(20);
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          const cardB = document.querySelectorAll('#two-card-section .vb-html-preview-card')[1];
          return {
            action: active?.getAttribute('data-vb-action'),
            inCardB: Boolean(active && cardB?.contains(active)),
          };
        })).toEqual({ action: 'fullscreen', inCardB: true });

        const twoCardsIntact = await page.evaluate(() => {
          const current = Array.from(document.querySelectorAll('#two-card-section .vb-html-preview-overlay-host iframe.vb-html-preview-iframe'));
          return (
            current.length === 2 &&
            current[0] === (window as any).__twoIframes[0] &&
            current[1] === (window as any).__twoIframes[1] &&
            current[0].parentElement === (window as any).__twoParents[0] &&
            current[1].parentElement === (window as any).__twoParents[1]
          );
        });
        expect(twoCardsIntact).toBe(true);

        // Focusing Card A first and scrolling to lazy-mount Card B must arm Card B's guards so
        // clicking directly into Card B exits cleanly to the following link or Card B's toolbar.
        const lazyInitialCount = await page.evaluate(() => ({
          iframes: document.querySelectorAll('#lazy-focus-section iframe.vb-html-preview-iframe').length,
          cards: document.querySelectorAll('#lazy-focus-section .vb-html-preview-card').length,
        }));
        expect(lazyInitialCount).toEqual({ iframes: 1, cards: 2 });

        await page.waitForFunction(() => {
          const f = document.querySelector('#lazy-focus-section iframe.vb-html-preview-iframe') as HTMLIFrameElement | null;
          return Boolean(f?.contentDocument?.querySelector('iframe[sandbox="allow-scripts"]'));
        });
        const lazyAHandle = (await page.$('#lazy-focus-section iframe.vb-html-preview-iframe'))!;
        const lazyAInner = (await (await (await lazyAHandle.contentFrame())!.$('iframe[sandbox="allow-scripts"]'))!.contentFrame())!;
        await page.evaluate(() => {
          const iframe = document.querySelector('#lazy-focus-section iframe.vb-html-preview-iframe')!;
          (window as any).__lazyAIframe = iframe;
          (window as any).__lazyAParent = iframe.parentElement;
        });

        await lazyAInner.click('#la1');
        await page.waitForTimeout(20);
        await page.$eval('#lazy-preview', (el) => {
          el.scrollTop = el.scrollHeight;
        });
        await page.waitForFunction(() => {
          const frames = document.querySelectorAll('#lazy-focus-section iframe.vb-html-preview-iframe');
          if (frames.length !== 2) return false;
          return Boolean((frames[1] as HTMLIFrameElement).contentDocument?.querySelector('iframe[sandbox="allow-scripts"]'));
        });
        await page.waitForTimeout(100);

        const lazyBGuards = await page.evaluate(() => {
          const cardB = document.querySelectorAll('#lazy-focus-section .vb-html-preview-card')[1];
          const before = cardB.querySelector('[data-vb-focus-guard="before"]') as HTMLElement;
          const after = cardB.querySelector('[data-vb-focus-guard="after"]') as HTMLElement;
          const iframe = cardB.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
          (window as any).__lazyBIframe = iframe;
          (window as any).__lazyBParent = iframe.parentElement;
          return { before: before.tabIndex, after: after.tabIndex, iframe: iframe.tabIndex };
        });
        expect(lazyBGuards).toEqual({ before: 0, after: 0, iframe: -1 });

        const lazyBHandle = (await page.$$('#lazy-focus-section iframe.vb-html-preview-iframe'))[1];
        const lazyBInner = (await (await (await lazyBHandle.contentFrame())!.$('iframe[sandbox="allow-scripts"]'))!.contentFrame())!;
        await lazyBInner.click('#lb2');
        await page.waitForTimeout(20);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => document.activeElement?.id)).toBe('lazy-after-b');

        await page.$eval('#lazy-preview', (el) => {
          el.scrollTop = 0;
        });
        await page.waitForTimeout(20);
        await lazyAInner.click('#la1');
        await page.waitForTimeout(20);
        await page.$eval('#lazy-preview', (el) => {
          el.scrollTop = el.scrollHeight;
        });
        await page.waitForTimeout(20);
        await lazyBInner.click('#lb1');
        await page.waitForTimeout(20);
        await page.keyboard.press('Shift+Tab');
        await page.waitForTimeout(20);
        expect(await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          const cardB = document.querySelectorAll('#lazy-focus-section .vb-html-preview-card')[1];
          return {
            action: active?.getAttribute('data-vb-action'),
            inCardB: Boolean(active && cardB?.contains(active)),
          };
        })).toEqual({ action: 'fullscreen', inCardB: true });

        const lazyIframesIntact = await page.evaluate(() => {
          const frames = Array.from(document.querySelectorAll('#lazy-focus-section iframe.vb-html-preview-iframe'));
          return (
            frames.length === 2 &&
            frames[0] === (window as any).__lazyAIframe &&
            frames[1] === (window as any).__lazyBIframe &&
            frames[0].parentElement === (window as any).__lazyAParent &&
            frames[1].parentElement === (window as any).__lazyBParent
          );
        });
        expect(lazyIframesIntact).toBe(true);

        // Confirm the overlay iframe stayed at its exact parent node throughout.
        const iframeIntact = await page.evaluate(() => {
          const current = document.querySelector('#overlay-section .vb-html-preview-overlay-host iframe.vb-html-preview-iframe');
          return (
            current === (window as any).__trackedIframe &&
            current?.parentElement === (window as any).__trackedParent
          );
        });
        expect(iframeIntact).toBe(true);

        // Parent container starting at display:none must wake card and mount iframe once displayed.
        const beforeReveal = await page.evaluate(() => ({
          slotTab: (document.querySelector('#hidden-body .vb-html-preview-slot') as HTMLElement)?.tabIndex,
          cardHidden: (document.querySelector('#hidden-parent .vb-html-preview-card') as HTMLElement)?.hidden,
          iframeCount: document.querySelectorAll('#hidden-parent iframe.vb-html-preview-iframe').length,
        }));
        expect(beforeReveal).toEqual({ slotTab: -1, cardHidden: true, iframeCount: 0 });

        await page.$eval('#hidden-parent', (el) => {
          (el as HTMLElement).style.display = 'block';
        });
        await page.waitForFunction(() => {
          const slot = document.querySelector('#hidden-body .vb-html-preview-slot') as HTMLElement | null;
          const card = document.querySelector('#hidden-parent .vb-html-preview-card') as HTMLElement | null;
          const iframe = document.querySelector('#hidden-parent iframe.vb-html-preview-iframe');
          return Boolean(slot && slot.tabIndex === 0 && card && !card.hidden && iframe);
        });
      } finally {
        await browser.close();
        server.close();
      }
    },
  );

  itWithChromium(
    'runs inline script and onclick under strict website/admin CSP, enforces opaque origin and host navigation lock, and reuses versioned cache with zero duplicate requests',
    async () => {
      if (!chromiumExecutablePath) {
        throw new Error(
          'Chromium executable is required when CI=true or VANBLOG_REQUIRE_BROWSER_TESTS=1.',
        );
      }
      const esmDir = path.resolve(__dirname, '../../../../../markdown-plugins/dist/esm');
      const cssPath = path.resolve(__dirname, '../../../style/html-preview.css');
      const nonce = 'YWJjZGVmMDEyMzQ1Njc4OQ==';
      const websiteCsp = [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
        "style-src 'self' 'unsafe-inline' https:",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data: https:",
        "connect-src 'self' https: wss:",
        "media-src 'self' blob: https:",
        "worker-src 'self' blob:",
        "frame-src 'self' https:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'self'",
        "form-action 'self'",
      ].join('; ');
      const adminCsp =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss:; media-src 'self' blob: https:; worker-src 'self' blob:; frame-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";

      const requestCounts = {
        host: 0,
        runner: 0,
        probe: 0,
        navTrapChild: 0,
        navTrapSelf: 0,
      };
      const cacheHeadersSeen: string[] = [];

      const makeCardHtml = (label: string) =>
        `<!doctype html><html><body>` +
        `<button id="btn-${label}" onclick="window.__btnClicks=(window.__btnClicks||0)+1;document.getElementById('status').textContent='clicked:'+window.__btnClicks;">Click ${label}</button>` +
        `<div id="status">init</div>` +
        `<pre id="probe-state">pending</pre>` +
        `<script>` +
        `window.__scriptRan=true;` +
        `window.__origin=window.origin;` +
        `try{void window.parent.document;window.__parentDomBlocked=false;}catch(_){window.__parentDomBlocked=true;}` +
        `try{void document.cookie;window.__cookieBlocked=false;}catch(_){window.__cookieBlocked=true;}` +
        `document.getElementById('status').textContent='script-ok';` +
        `</script></body></html>`;

      const escapePre = (html: string) =>
        html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

      const websitePage = (title: string, cardLabels: string[]) =>
        `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="/html-preview.css"></head><body>` +
        `<div id="root" class="markdown-body">` +
        cardLabels
          .map(
            (label) =>
              `<pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-title="${label}">${escapePre(makeCardHtml(label))}</code></pre>`,
          )
          .join('') +
        `</div>` +
        `<script type="module" nonce="${nonce}" src="/boot.js"></script>` +
        `</body></html>`;

      const adminPage = `<!doctype html><html><head><meta charset="utf-8"><title>Admin</title><link rel="stylesheet" href="/html-preview.css"></head><body>` +
        `<div id="root" class="markdown-body">` +
        `<pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-title="adm">${escapePre(makeCardHtml('adm'))}</code></pre>` +
        `</div>` +
        `<script type="module" src="/boot.js"></script>` +
        `</body></html>`;

      const bootJs = `import { enhanceHtmlPreviewBlocks } from '/esm/htmlPreview.js';
enhanceHtmlPreviewBlocks(document.getElementById('root'), 'light', {
  lazy: false,
  debounceMs: 0,
  enableSourceAndCopy: false,
});
window.__booted = true;
`;

      const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname === HTML_SANDBOX_HOST_PATH) {
          requestCounts.host += 1;
          const cc = buildHtmlSandboxCacheControl(req.url, HTML_SANDBOX_HOST_VERSION);
          cacheHeadersSeen.push(`host:${cc}`);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': buildHtmlSandboxHostContentSecurityPolicy(),
            'X-Robots-Tag': 'noindex, nofollow',
            'Referrer-Policy': 'no-referrer',
            'Cache-Control': cc,
          });
          res.end(buildHtmlSandboxHostDocument());
          return;
        }
        if (reqUrl.pathname === HTML_SANDBOX_RUNNER_PATH) {
          requestCounts.runner += 1;
          const cc = buildHtmlSandboxCacheControl(req.url, HTML_SANDBOX_RUNNER_VERSION);
          cacheHeadersSeen.push(`runner:${cc}`);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': buildHtmlSandboxContentSecurityPolicy(),
            'X-Robots-Tag': 'noindex, nofollow',
            'Referrer-Policy': 'no-referrer',
            'Cache-Control': cc,
          });
          res.end(buildHtmlSandboxRunnerDocument());
          return;
        }
        if (reqUrl.pathname === '/probe') {
          requestCounts.probe += 1;
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('probe-hit');
          return;
        }
        if (reqUrl.pathname === '/nav-trap-child') {
          requestCounts.navTrapChild += 1;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body>trap-child</body></html>');
          return;
        }
        if (reqUrl.pathname === '/nav-trap-self') {
          requestCounts.navTrapSelf += 1;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body>trap-self</body></html>');
          return;
        }
        if (reqUrl.pathname === '/boot.js') {
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
          res.end(bootJs);
          return;
        }
        if (reqUrl.pathname === '/html-preview.css') {
          res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
          res.end(fs.readFileSync(cssPath));
          return;
        }
        if (reqUrl.pathname.startsWith('/esm/') && reqUrl.pathname.endsWith('.js')) {
          const target = path.join(esmDir, path.basename(reqUrl.pathname));
          if (fs.existsSync(target)) {
            res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
            res.end(fs.readFileSync(target));
            return;
          }
        }
        if (reqUrl.pathname === '/admin') {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': adminCsp,
          });
          res.end(adminPage);
          return;
        }
        if (reqUrl.pathname === '/page-2') {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': websiteCsp,
          });
          res.end(websitePage('Page 2', ['p2']));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': websiteCsp,
        });
        res.end(websitePage('Website', ['w1', 'w2']));
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      const browser = await chromium.launch({ executablePath: chromiumExecutablePath });
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await context.addCookies([
          { name: 'vanblog_token', value: 'secret-session', url: baseUrl },
        ]);

        const consoleErrors: string[] = [];
        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            consoleErrors.push(msg.text());
          }
        });

        const pollUntil = async (check: () => Promise<boolean>, label: string, timeoutMs = 5000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (await check()) return;
            await page.waitForTimeout(25);
          }
          throw new Error(`Timed out waiting for: ${label}`);
        };

        const waitForSandboxFrames = async (expectedCount: number, label: string) => {
          await pollUntil(
            () =>
              page.evaluate((count) => {
                const frames = Array.from(document.querySelectorAll('iframe.vb-html-preview-iframe'));
                return (
                  frames.length === count &&
                  frames.every((f) => {
                    const doc = (f as HTMLIFrameElement).contentDocument;
                    return (
                      Boolean(doc?.querySelector('iframe[sandbox="allow-scripts"]')) &&
                      Array.from(
                        doc?.querySelectorAll('meta[http-equiv="Content-Security-Policy"]') || [],
                      ).some((m) => m.getAttribute('content') === "frame-src 'none'")
                    );
                  })
                );
              }, expectedCount),
            label,
          );
        };

        const getInnerFrame = async (index: number) => {
          const hosts = await page.$$('iframe.vb-html-preview-iframe');
          const hostFrame = await hosts[index].contentFrame();
          const innerHandle = await hostFrame!.$('iframe[sandbox="allow-scripts"]');
          return (await innerHandle!.contentFrame())!;
        };

        const assertInteractiveAndIsolated = async (index: number, label: string) => {
          const inner = await getInnerFrame(index);
          await pollUntil(
            () => inner.evaluate(() => (window as any).__scriptRan === true),
            `${label} inline script execution`,
          );
          const isolation = await inner.evaluate(() => ({
            origin: window.origin,
            parentDomBlocked: (window as any).__parentDomBlocked,
            cookieBlocked: (window as any).__cookieBlocked,
            status: document.getElementById('status')?.textContent,
          }));
          expect(isolation).toEqual({
            origin: 'null',
            parentDomBlocked: true,
            cookieBlocked: true,
            status: 'script-ok',
          });
          await inner.click(`#btn-${label}`);
          await pollUntil(
            () => inner.evaluate(() => document.getElementById('status')?.textContent === 'clicked:1'),
            `${label} inline onclick handler`,
          );
          return inner;
        };

        // Website strict CSP: 2 cards on first load -> 1 host + 1 runner HTTP fetch, both 2/2 interactive.
        await page.goto(`${baseUrl}/website`);
        await waitForSandboxFrames(2, 'website sandbox frames');
        const w1Inner = await assertInteractiveAndIsolated(0, 'w1');
        await assertInteractiveAndIsolated(1, 'w2');
        expect(consoleErrors).toEqual([]);
        expect(requestCounts.host).toBe(1);
        expect(requestCounts.runner).toBe(1);
        expect(cacheHeadersSeen).toEqual([
          `host:${HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL}`,
          `runner:${HTML_SANDBOX_IMMUTABLE_CACHE_CONTROL}`,
        ]);

        // Cross-page navigation under Website CSP must reuse cached host & runner (0 duplicate requests).
        await page.goto(`${baseUrl}/page-2`);
        await waitForSandboxFrames(1, 'page-2 sandbox frame');
        await assertInteractiveAndIsolated(0, 'p2');
        expect(consoleErrors).toEqual([]);
        expect(requestCounts.host).toBe(1);
        expect(requestCounts.runner).toBe(1);

        // Admin/Caddy strict CSP (script-src 'self'): 2/2 interactive + still 0 duplicate host/runner requests.
        await page.goto(`${baseUrl}/admin`);
        await waitForSandboxFrames(1, 'admin sandbox frame');
        const adminInner = await assertInteractiveAndIsolated(0, 'adm');
        expect(consoleErrors).toEqual([]);
        expect(requestCounts.host).toBe(1);
        expect(requestCounts.runner).toBe(1);

        // Verify connect-src 'none' and post-boot host frame-src 'none' navigation lock block egress and redirects.
        const hostFrameEl = await page.$('iframe.vb-html-preview-iframe');
        const hostLockApplied = await page.evaluate((el) => {
          const doc = (el as HTMLIFrameElement).contentDocument!;
          const metas = Array.from(doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')).map(
            (m) => m.getAttribute('content'),
          );
          const innerSrc = doc.querySelector('iframe')?.getAttribute('src');
          return { metas, innerSrc };
        }, hostFrameEl!);
        expect(hostLockApplied.innerSrc).toBe(HTML_SANDBOX_RUNNER_URL);
        expect(hostLockApplied.metas).toContain(`frame-src ${baseUrl}${HTML_SANDBOX_RUNNER_PATH}`);
        expect(hostLockApplied.metas).toContain("frame-src 'none'");

        await adminInner.evaluate(async (url) => {
          try {
            await fetch(`${url}/probe`);
          } catch (_) {
            // Expected CSP block.
          }
          const nested = document.createElement('iframe');
          nested.src = `${url}/nav-trap-child`;
          document.body.appendChild(nested);
          try {
            window.location.href = `${url}/nav-trap-self`;
          } catch (_) {
            // Expected navigation lock.
          }
        }, baseUrl);
        await page.waitForTimeout(250);
        expect(requestCounts.probe).toBe(0);
        expect(requestCounts.navTrapChild).toBe(0);
        expect(requestCounts.navTrapSelf).toBe(0);
        // Verify hostFrameUrl reference didn't navigate away from versioned host.
        const hostHrefAfterTrap = await page.evaluate(
          (el) => (el as HTMLIFrameElement).contentWindow?.location.pathname + (el as HTMLIFrameElement).contentWindow!.location.search,
          hostFrameEl!,
        );
        expect(hostHrefAfterTrap).toBe(HTML_SANDBOX_HOST_URL);
        void w1Inner;
      } finally {
        await browser.close();
        server.close();
      }
    },
  );

  it('keeps DocumentViewer callers on the non-lazy inline path with the original mount delay', async () => {
    let observerCount = 0;
    class MockIntersectionObserver {
      constructor() {
        observerCount += 1;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

    const markdown = ['```html-preview title="Viewer"', '<div>Viewer</div>', '```'].join('\n');
    const plugin = htmlPreviewPlugin('light', { debounceMs: 350 });
    const html = String(
      getProcessor({
        plugins: [gfm(), plugin],
        remarkRehype: { allowDangerousHtml: true },
        sanitize: configureMarkdownSanitizeSchema,
      }).processSync(markdown),
    );
    const viewer = document.createElement('div');
    viewer.className = 'document-viewer';
    const markdownBody = document.createElement('div');
    markdownBody.className = 'markdown-body';
    viewer.appendChild(markdownBody);
    document.body.appendChild(viewer);
    let cleanup: (() => void) | null = null;
    try {
      markdownBody.innerHTML = html;
      const result = plugin.viewerEffect?.({ markdownBody } as any);
      cleanup = typeof result === 'function' ? result : null;

      expect(document.querySelector('.vb-html-preview-overlay-host')).toBeNull();
      const card = markdownBody.querySelector('.vb-html-preview-card') as HTMLElement;
      expect(card).toBeTruthy();
      expect(card.parentElement).toBe(markdownBody);
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBeNull();
      expect(observerCount).toBe(0);

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(card.querySelector('iframe.vb-html-preview-iframe')).toBeNull();
      expect(observerCount).toBe(0);

      await waitFor(
        () => {
          expect(card.querySelector('iframe.vb-html-preview-iframe')).not.toBeNull();
        },
        { timeout: 1500 },
      );
      expect(observerCount).toBe(0);
      expect(document.querySelector('.vb-html-preview-overlay-host')).toBeNull();
    } finally {
      viewer.remove();
      cleanup?.();
    }
  });

  it('ignores modified Tab keys and preventDefault()ed Shift+Tab without hijacking focus', () => {
    const markdown = [
      'Before',
      '',
      '```html-preview title="TabGuard"',
      '<button>Inside</button>',
      '```',
      '',
      'After',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const afterEl = document.createElement('button');
      afterEl.type = 'button';
      afterEl.textContent = 'After';
      markdownBody.appendChild(afterEl);
      const host = findOverlayHost(previewEl)!;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const afterGuard = card.querySelector('[data-vb-focus-guard="after"]') as HTMLElement;
      const slot = markdownBody.querySelector('.vb-html-preview-slot') as HTMLElement;
      const fullscreenBtn = card.querySelector(
        'button[data-vb-action="fullscreen"]',
      ) as HTMLButtonElement;
      const iframe = card.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;

      afterEl.focus();
      for (const modifier of [
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
      ]) {
        afterEl.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true, ...modifier }),
        );
        expect(document.activeElement).toBe(afterEl);
        expect(afterGuard.tabIndex).toBe(-1);
        expect(iframe.tabIndex).toBe(-1);
      }

      // Control handler calling preventDefault() on plain Shift+Tab must keep focus ownership.
      afterEl.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' && event.shiftKey) {
          event.preventDefault();
        }
      });
      afterEl.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(afterEl);
      expect(afterGuard.tabIndex).toBe(-1);

      // Slot and card Tab handlers must also ignore modified Tab shortcuts.
      const ctrlTabOnSlot = new KeyboardEvent('keydown', {
        key: 'Tab',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      slot.dispatchEvent(ctrlTabOnSlot);
      expect(ctrlTabOnSlot.defaultPrevented).toBe(false);

      fullscreenBtn.focus();
      const altTabOnCard = new KeyboardEvent('keydown', {
        key: 'Tab',
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      fullscreenBtn.dispatchEvent(altTabOnCard);
      expect(altTabOnCard.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(fullscreenBtn);
      expect(afterGuard.tabIndex).toBe(-1);
      expect(iframe.tabIndex).toBe(-1);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('releases body scroll lock and Escape handling when a fullscreen overlay card becomes hidden', async () => {
    const markdown = ['```html-preview title="FullscreenHide"', '<div>FS</div>', '```'].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const wrap = document.createElement('div');
    const previewEl = document.createElement('div');
    previewEl.className = 'bytemd-preview';
    const markdownBody = document.createElement('div');
    markdownBody.className = 'markdown-body';
    previewEl.appendChild(markdownBody);
    wrap.appendChild(previewEl);
    document.body.appendChild(wrap);
    document.body.style.overflow = 'auto';

    const resizeCallbacks: Array<() => void> = [];
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(() => callback([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const fullscreenBtn = card.querySelector(
        'button[data-vb-action="fullscreen"]',
      ) as HTMLButtonElement;

      fullscreenBtn.click();
      expect(card.classList.contains('vb-html-preview-card--fullscreen')).toBe(true);
      expect(document.body.style.overflow).toBe('hidden');

      wrap.style.display = 'none';
      resizeCallbacks.forEach((cb) => cb());
      await waitFor(() => {
        expect(card.hidden).toBe(true);
        expect(card.classList.contains('vb-html-preview-card--fullscreen')).toBe(false);
        expect(document.body.style.overflow).toBe('auto');
      });

      // Escape listener must be detached so pressing Escape no longer intercepts or calls preventDefault.
      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      document.dispatchEvent(escEvent);
      expect(escEvent.defaultPrevented).toBe(false);
    } finally {
      wrap.remove();
      document.body.style.overflow = '';
      simulator.unmount();
    }
  });

  it('disarms peer overlay card guards when resetting a focused card', () => {
    const markdown = [
      '```html-preview title="CardOne"',
      '<button>One</button>',
      '```',
      '',
      '```html-preview title="CardTwo"',
      '<button>Two</button>',
      '```',
    ].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(cards).toHaveLength(2);
      const firstIframe = cards[0].querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      const secondBefore = cards[1].querySelector('[data-vb-focus-guard="before"]') as HTMLElement;
      const secondAfter = cards[1].querySelector('[data-vb-focus-guard="after"]') as HTMLElement;
      const firstReset = cards[0].querySelector('button[data-vb-action="reset"]') as HTMLButtonElement;

      firstIframe.focus();
      expect(document.activeElement).toBe(firstIframe);
      expect(secondBefore.tabIndex).toBe(0);
      expect(secondAfter.tabIndex).toBe(0);

      firstReset.click();
      expect(secondBefore.tabIndex).toBe(-1);
      expect(secondAfter.tabIndex).toBe(-1);
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('preserves explicit syncHtmlPreviewTheme across subsequent viewerEffect updates with stale initialTheme', () => {
    const markdown = ['```html-preview title="ThemeKeep"', '<div>Themed</div>', '```'].join('\n');
    const light = renderAdminPreviewMarkdown(markdown, 'light');
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(light.plugin, markdownBody);
    try {
      simulator.update(light.html);
      const host = findOverlayHost(previewEl)!;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const darkAdaptBtn = card.querySelector(
        'button[data-vb-action="dark-adapt"]',
      ) as HTMLButtonElement;
      expect(darkAdaptBtn.hidden).toBe(true);

      syncHtmlPreviewTheme(markdownBody, 'dark');
      expect(darkAdaptBtn.hidden).toBe(false);

      // Re-run viewerEffect using the stale light plugin closure and add a second block.
      const updated = renderAdminPreviewMarkdown(
        `${markdown}\n\n\`\`\`html-preview title="Added"\n<div>New</div>\n\`\`\``,
        'light',
      );
      simulator.update(updated.html, light.plugin);
      const cards = Array.from(host.querySelectorAll<HTMLElement>('.vb-html-preview-card'));
      expect(cards).toHaveLength(2);
      cards.forEach((item) => {
        const btn = item.querySelector('button[data-vb-action="dark-adapt"]') as HTMLButtonElement;
        expect(btn.hidden).toBe(false);
      });
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });

  it('skips full syncVisibility on hover-only vb-source-hover-active class toggles', async () => {
    const markdown = ['```html-preview title="HoverSkip"', '<div>Hover</div>', '```'].join('\n');
    const { plugin, html } = renderAdminPreviewMarkdown(markdown);
    const { previewEl, markdownBody } = createPreviewShell();
    const simulator = createBytemdSimulator(plugin, markdownBody);
    try {
      simulator.update(html);
      const host = findOverlayHost(previewEl)!;
      const card = host.querySelector('.vb-html-preview-card') as HTMLElement;
      const slot = markdownBody.querySelector('.vb-html-preview-slot') as HTMLElement;
      const styleSpy = vi.spyOn(window, 'getComputedStyle');
      styleSpy.mockClear();

      slot.classList.add('vb-source-hover-active');
      await waitFor(() => {
        expect(card.classList.contains('vb-source-hover-active')).toBe(true);
      });
      expect(styleSpy).not.toHaveBeenCalled();

      slot.classList.remove('vb-source-hover-active');
      await waitFor(() => {
        expect(card.classList.contains('vb-source-hover-active')).toBe(false);
      });
      expect(styleSpy).not.toHaveBeenCalled();
    } finally {
      previewEl.remove();
      simulator.unmount();
    }
  });
});
