// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enhanceHtmlPreviewBlocks } from '../components/Markdown/htmlPreview';

async function waitForAssertion(fn: () => void, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      fn();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

describe('htmlPreview DOM fullscreen height preservation', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('preserves pre-fullscreen card height when exiting fullscreen in enhanceHtmlPreviewBlocks', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<pre class="vb-html-preview-pre"><code data-vb-html-preview="true"><div>Hi</div></code></pre>';
    document.body.appendChild(root);

    const cleanup = enhanceHtmlPreviewBlocks(root, 'light', { lazy: false });
    try {
      const iframe = root.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      const stage = root.querySelector('.vb-html-preview-stage') as HTMLElement;
      const fsBtn = root.querySelector('button[data-vb-action="fullscreen"]') as HTMLButtonElement;
      const resetBtn = root.querySelector('button[data-vb-action="reset"]') as HTMLButtonElement;
      const darkAdaptBtn = root.querySelector('button[data-vb-action="dark-adapt"]') as HTMLButtonElement;
      expect(resetBtn).toBeTruthy();
      expect(darkAdaptBtn).toBeTruthy();
      expect(darkAdaptBtn.hidden).toBe(true);
      expect(root.querySelector('button[data-vb-action="source"]')).toBeNull();
      expect(root.querySelector('button[data-vb-action="copy"]')).toBeNull();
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
      await waitForAssertion(() => {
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
        livePort.postMessage({ type: 'vb-sandbox-height', height: 240 });
        await waitForAssertion(() => {
          expect(stage.style.height).toBe('240px');
        });

        fsBtn.click();
        livePort.postMessage({ type: 'vb-sandbox-height', height: 1100 });
        await new Promise((r) => setTimeout(r, 20));

        fsBtn.click();
        expect(stage.style.height).toBe('240px');
      } finally {
        initPort.close();
        livePort.close();
      }
    } finally {
      cleanup();
    }
  });

  it('shows dark-adapt toggle in dark mode, tracks vb-sandbox-adapt-state, and posts darkAdapt toggles over livePort', async () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-dark="auto"><div style="background:#fff">White</div></code></pre>';
    document.body.appendChild(root);

    const cleanup = enhanceHtmlPreviewBlocks(root, 'dark', { lazy: false });
    try {
      const iframe = root.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
      const darkAdaptBtn = root.querySelector('button[data-vb-action="dark-adapt"]') as HTMLButtonElement;
      expect(darkAdaptBtn.hidden).toBe(false);
      expect(darkAdaptBtn.getAttribute('aria-pressed')).toBe('false');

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
      await waitForAssertion(() => {
        expect(renderPayload?.darkAdapt).toBe('auto');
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
        await waitForAssertion(() => {
          expect(darkAdaptBtn.getAttribute('aria-pressed')).toBe('true');
        });

        darkAdaptBtn.click();
        await waitForAssertion(() => {
          expect(darkAdaptBtn.getAttribute('aria-pressed')).toBe('false');
          expect(
            liveReceived.some((m) => m.type === 'vb-sandbox-theme' && m.darkAdapt === 'off'),
          ).toBe(true);
        });

        darkAdaptBtn.click();
        await waitForAssertion(() => {
          expect(darkAdaptBtn.getAttribute('aria-pressed')).toBe('true');
          expect(
            liveReceived.some((m) => m.type === 'vb-sandbox-theme' && m.darkAdapt === 'invert'),
          ).toBe(true);
        });
      } finally {
        initPort.close();
        livePort.close();
      }
    } finally {
      cleanup();
    }
  });

  it('persists manual darkAdapt preference across Viewer remounts and resets when declared dark changes', async () => {
    const write = document.createElement('div');
    write.id = 'write';
    document.body.appendChild(write);

    const mountMarkup = (declaredDark: string) => {
      const inner = document.createElement('div');
      inner.innerHTML = `<pre class="vb-html-preview-pre"><code data-vb-html-preview="true" data-vb-html-title="Persist" data-vb-html-dark="${declaredDark}"><div>Card</div></code></pre>`;
      write.replaceChildren(inner);
      return inner;
    };

    const firstInner = mountMarkup('auto');
    const cleanup1 = enhanceHtmlPreviewBlocks(firstInner, 'dark', { lazy: false });
    const firstBtn = firstInner.querySelector('button[data-vb-action="dark-adapt"]') as HTMLButtonElement;
    // Toggle from default auto/base -> invert, then -> off.
    firstBtn.click();
    firstBtn.click();
    cleanup1();

    const secondInner = mountMarkup('auto');
    const cleanup2 = enhanceHtmlPreviewBlocks(secondInner, 'dark', { lazy: false });
    try {
      const iframe = secondInner.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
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
      let payload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        payload = ev.data;
      };
      try {
        await waitForAssertion(() => {
          expect(payload?.darkAdapt).toBe('off');
        });
      } finally {
        initPort.close();
      }
    } finally {
      cleanup2();
    }

    // Changing declared dark attribute must adopt the new author value instead of stale manual pref.
    const thirdInner = mountMarkup('invert');
    const cleanup3 = enhanceHtmlPreviewBlocks(thirdInner, 'dark', { lazy: false });
    try {
      const iframe = thirdInner.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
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
      let payload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        payload = ev.data;
      };
      try {
        await waitForAssertion(() => {
          expect(payload?.darkAdapt).toBe('invert');
        });
      } finally {
        initPort.close();
      }
    } finally {
      cleanup3();
    }

    // Switching back auto -> invert -> auto must stay auto (stale off override cleared).
    const fourthInner = mountMarkup('auto');
    const cleanup4 = enhanceHtmlPreviewBlocks(fourthInner, 'dark', { lazy: false });
    try {
      const iframe = fourthInner.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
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
      let payload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        payload = ev.data;
      };
      try {
        await waitForAssertion(() => {
          expect(payload?.darkAdapt).toBe('auto');
        });
      } finally {
        initPort.close();
      }
    } finally {
      cleanup4();
    }
  });

  it('syncs updated host CSS tokens over livePort when switching dark style presets', async () => {
    const styleEl = document.createElement('style');
    styleEl.id = 'vanblog-style-tokens';
    document.head.appendChild(styleEl);
    document.documentElement.style.setProperty('--vb-color-bg', '#0c1814');

    const root = document.createElement('div');
    root.innerHTML =
      '<pre class="vb-html-preview-pre"><code data-vb-html-preview="true"><div>Preset</div></code></pre>';
    document.body.appendChild(root);

    const cleanup = enhanceHtmlPreviewBlocks(root, 'dark', { lazy: false });
    try {
      const iframe = root.querySelector('iframe.vb-html-preview-iframe') as HTMLIFrameElement;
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
      await waitForAssertion(() => {
        expect(renderPayload?.tokens?.bg).toBe('#0c1814');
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
      livePort.onmessage = (ev: MessageEvent) => liveReceived.push(ev.data);
      try {
        document.documentElement.style.setProperty('--vb-color-bg', '#060807');
        await waitForAssertion(() => {
          expect(
            liveReceived.some(
              (m) => m.type === 'vb-sandbox-theme' && m.tokens?.bg === '#060807',
            ),
          ).toBe(true);
        });
      } finally {
        initPort.close();
        livePort.close();
      }
    } finally {
      cleanup();
      styleEl.remove();
      document.documentElement.style.removeProperty('--vb-color-bg');
    }
  });
});
