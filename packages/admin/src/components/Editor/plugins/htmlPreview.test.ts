import gfm from '@bytemd/plugin-gfm';
import { syncHtmlPreviewTheme } from '@vanblog/markdown-plugins/html-preview';
import { waitFor } from '@testing-library/react';
import { getProcessor } from 'bytemd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceHoverPlugin } from '../../MarkdownEditor/plugins/sourceHover';
import { configureMarkdownSanitizeSchema } from '../sanitize';
import { htmlPreviewPlugin } from './htmlPreview';

type AdminPreviewPlugin = ReturnType<typeof htmlPreviewPlugin>;

function renderAdminPreviewMarkdown(markdown: string, theme: 'light' | 'dark' = 'light') {
  const plugin = htmlPreviewPlugin(theme, { debounceMs: 0 });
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
});
