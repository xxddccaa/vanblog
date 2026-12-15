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
      expect(resetBtn).toBeTruthy();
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
});
