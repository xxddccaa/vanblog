import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  navTheme: 'light',
};

vi.mock('@umijs/max', () => ({
  __esModule: true,
  useModel: () => ({
    initialState: {
      settings: {
        navTheme: mockState.navTheme,
      },
    },
  }),
}));

let HtmlArticleEditor: React.ComponentType<any>;

beforeAll(async () => {
  HtmlArticleEditor = (await import('./index')).default;
}, 60000);

describe('HtmlArticleEditor live remount and fullscreen Escape handling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockState.navTheme = 'light';
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('remounts sandbox iframe with new html after debounce without clicking Reset and exits fullscreen via MessagePort Escape', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <HtmlArticleEditor value="<h1>Initial Work</h1>" onChange={onChange} />,
    );

    const initialIframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    expect(initialIframe).toBeTruthy();
    expect(initialIframe.getAttribute('src')).toBe('/sandbox/html-host');

    const updatedHtml = '<h1>Updated Live Work</h1>';
    rerender(<HtmlArticleEditor value={updatedHtml} onChange={onChange} />);

    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });

    vi.useRealTimers();

    const nextIframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    expect(nextIframe).toBeTruthy();
    expect(nextIframe).not.toBe(initialIframe);

    // Simulate handshake on the newly mounted iframe and verify live Escape forwarding exits fullscreen.
    const postedToHost: any[] = [];
    const mockHostWindow = {
      postMessage: (msg: any, targetOrigin: string, transfer?: Transferable[]) => {
        postedToHost.push({ msg, targetOrigin, transfer });
      },
    } as any;
    Object.defineProperty(nextIframe, 'contentWindow', {
      configurable: true,
      value: mockHostWindow,
    });

    let initPort: MessagePort | null = null;
    let livePort: MessagePort | null = null;
    try {
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'vb-sandbox-boot' },
            source: mockHostWindow,
            origin: window.location.origin,
          }),
        );
        await Promise.resolve();
      });

      expect(postedToHost).toHaveLength(1);
      expect(postedToHost[0].msg.type).toBe('vb-sandbox-init');
      expect(postedToHost[0].targetOrigin).toBe(window.location.origin);
      initPort = postedToHost[0].transfer[0] as MessagePort;
      let capturedToken = '';
      let receivedRenderedHtml = '';
      initPort.onmessage = (ev: MessageEvent) => {
        capturedToken = ev.data?.token || '';
        receivedRenderedHtml = ev.data?.html || '';
      };

      await waitFor(() => {
        expect(receivedRenderedHtml).toBe(updatedHtml);
        expect(capturedToken.length).toBeGreaterThanOrEqual(16);
      });

      // Enter fullscreen before completing live port mount.
      fireEvent.click(screen.getByTestId('html-editor-fullscreen-btn'));
      expect(document.querySelector('.vb-html-editor-pane--fullscreen')).toBeTruthy();

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'vb-sandbox-mounted', token: capturedToken },
            source: mockHostWindow,
            origin: window.location.origin,
          }),
        );
        await Promise.resolve();
      });

      expect(postedToHost).toHaveLength(2);
      expect(postedToHost[1].msg).toEqual({
        type: 'vb-sandbox-live-init',
        token: capturedToken,
      });
      livePort = postedToHost[1].transfer[0] as MessagePort;

      // Sending vb-sandbox-escape over the live MessagePort must exit fullscreen cleanly.
      livePort.postMessage({ type: 'vb-sandbox-escape' });
      await waitFor(() => {
        expect(document.querySelector('.vb-html-editor-pane--fullscreen')).toBeNull();
      });
    } finally {
      initPort?.close();
      livePort?.close();
    }
  });
});
