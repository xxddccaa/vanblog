import gfm from '@bytemd/plugin-gfm';
import { waitFor } from '@testing-library/react';
import { getProcessor } from 'bytemd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceHoverPlugin } from '../../MarkdownEditor/plugins/sourceHover';
import { configureMarkdownSanitizeSchema } from '../sanitize';
import { htmlPreviewPlugin } from './htmlPreview';

describe('admin htmlPreviewPlugin AST & sourceHover integration', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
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
