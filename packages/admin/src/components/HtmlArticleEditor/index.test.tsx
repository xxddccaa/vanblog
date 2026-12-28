import { HTML_SANDBOX_HOST_URL } from '@vanblog/markdown-plugins/html-sandbox';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Modal } from 'antd';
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
    const events: string[] = [];
    const origAddEventListener = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'message') {
        events.push('listen:message');
      }
      return origAddEventListener(type, listener, options);
    });
    const srcDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src')!;
    vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(function (
      this: HTMLIFrameElement,
      val: string,
    ) {
      if (val === HTML_SANDBOX_HOST_URL) {
        events.push('iframe:src');
      }
      return srcDesc.set!.call(this, val);
    });

    const onChange = vi.fn();
    const { rerender } = render(
      <HtmlArticleEditor value="<h1>Initial Work</h1>" onChange={onChange} />,
    );

    const initialIframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    expect(initialIframe).toBeTruthy();
    expect(initialIframe.getAttribute('src')).toBe(HTML_SANDBOX_HOST_URL);
    expect(events.indexOf('listen:message')).toBeGreaterThan(-1);
    expect(events.indexOf('iframe:src')).toBeGreaterThan(events.indexOf('listen:message'));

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

  it('indents and unindents selected lines with Tab/Shift+Tab, cancels pending debounce on Reset, and confirms before overwriting on file import', async () => {
    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    let latestValue = 'line1\nline2\nline3';
    const onChange = vi.fn((next: string) => {
      latestValue = next;
    });

    const { rerender } = render(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    const textarea = screen.getByTestId('html-article-textarea') as HTMLTextAreaElement;

    // Multi-line Tab indent preserves lines and indents by 2 spaces.
    textarea.selectionStart = 0;
    textarea.selectionEnd = latestValue.length;
    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(latestValue).toBe('  line1\n  line2\n  line3');

    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    textarea.selectionStart = 0;
    textarea.selectionEnd = latestValue.length;
    fireEvent.keyDown(textarea, { key: 'Tab', shiftKey: true });
    expect(latestValue).toBe('line1\nline2\nline3');

    // Clicking preview Reset inside the 350ms debounce window must mount only once.
    const iframeBeforeReset = document.querySelector(
      'iframe.vb-html-editor-iframe',
    ) as HTMLIFrameElement;
    rerender(<HtmlArticleEditor value="<h1>Fast Edit</h1>" onChange={onChange} />);
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(screen.getByTestId('html-editor-reset-btn'));
    const iframeAfterReset = document.querySelector(
      'iframe.vb-html-editor-iframe',
    ) as HTMLIFrameElement;
    expect(iframeAfterReset).not.toBe(iframeBeforeReset);

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(document.querySelector('iframe.vb-html-editor-iframe')).toBe(iframeAfterReset);

    // Importing a file when editor has content must prompt before replacing.
    vi.useRealTimers();
    rerender(<HtmlArticleEditor value="<h1>Existing Work</h1>" onChange={onChange} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const mockFile = {
      name: 'imported.html',
      text: async () => '<h1>Imported File</h1>',
    };
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [mockFile] } });
      await Promise.resolve();
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0][0].title).toContain('imported.html');
    expect(onChange).not.toHaveBeenCalledWith('<h1>Imported File</h1>');

    act(() => {
      confirmSpy.mock.calls[0][0].onOk?.();
    });
    expect(onChange).toHaveBeenCalledWith('<h1>Imported File</h1>');
  });

  it('preserves leading newline on Shift+Tab at index 0 and confirms overwrite if edited while awaiting file import', async () => {
    vi.useRealTimers();
    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    let latestValue = '\nfoo';
    const onChange = vi.fn((next: string) => {
      latestValue = next;
    });

    const { rerender } = render(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    const textarea = screen.getByTestId('html-article-textarea') as HTMLTextAreaElement;

    // Leading newline at cursor index 0 must not duplicate line breaks on Shift+Tab.
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;
    fireEvent.keyDown(textarea, { key: 'Tab', shiftKey: true });
    expect(latestValue).toBe('\nfoo');

    // Indented leading line unindents cleanly without corrupting following lines.
    latestValue = '  \nfoo';
    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;
    fireEvent.keyDown(textarea, { key: 'Tab', shiftKey: true });
    expect(latestValue).toBe('\nfoo');

    // Start importing into an empty editor, then type before file.text() resolves.
    latestValue = '';
    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    let resolveFileText: (content: string) => void = () => {};
    const deferredText = new Promise<string>((resolve) => {
      resolveFileText = resolve;
    });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const delayedFile = {
      name: 'delayed.html',
      text: () => deferredText,
    };

    fireEvent.change(fileInput, { target: { files: [delayedFile] } });
    latestValue = '<p>Typed while reading</p>';
    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);

    await act(async () => {
      resolveFileText('<h1>Delayed Import</h1>');
      await Promise.resolve();
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalledWith('<h1>Delayed Import</h1>');

    act(() => {
      confirmSpy.mock.calls[0][0].onOk?.();
    });
    expect(onChange).toHaveBeenCalledWith('<h1>Delayed Import</h1>');

    // Verify stable onChange handler reads latestValueRef after prop updates on Tab/Shift+Tab.
    latestValue = 'initial';
    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    latestValue = 'updated-line';
    rerender(<HtmlArticleEditor value={latestValue} onChange={onChange} />);
    const updatedTextarea = screen.getByTestId('html-article-textarea') as HTMLTextAreaElement;
    updatedTextarea.selectionStart = 0;
    updatedTextarea.selectionEnd = 0;
    fireEvent.keyDown(updatedTextarea, { key: 'Tab' });
    expect(latestValue).toBe('  updated-line');
  });

  it('ships 4 zero-network starter templates, sends reportErrors=true, and safely renders/dedups/clears console errors', async () => {
    vi.useRealTimers();
    const { HTML_STARTER_TEMPLATES } = await import('./starterTemplates');
    expect(HTML_STARTER_TEMPLATES).toHaveLength(4);
    for (const template of HTML_STARTER_TEMPLATES) {
      expect(template.html).not.toMatch(/https?:\/\//i);
      expect(template.html).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b/i);
      expect(template.html).toContain('data-theme="dark"');
    }

    const confirmSpy = vi
      .spyOn(Modal, 'confirm')
      .mockImplementation((() => ({ destroy: vi.fn(), update: vi.fn() })) as any);
    let currentValue = '';
    const onChange = vi.fn((next: string) => {
      currentValue = next;
    });

    const { rerender } = render(<HtmlArticleEditor value={currentValue} onChange={onChange} />);

    // Open template dropdown and apply first template into empty editor without confirm prompt.
    fireEvent.click(screen.getByTestId('html-template-dropdown'));
    const firstOption = await screen.findByTestId(`html-template-option-${HTML_STARTER_TEMPLATES[0].key}`);
    fireEvent.click(firstOption);
    expect(onChange).toHaveBeenCalledWith(HTML_STARTER_TEMPLATES[0].html);
    expect(confirmSpy).not.toHaveBeenCalled();

    // Replacing non-empty editor asks Modal.confirm first.
    rerender(<HtmlArticleEditor value="<h1>Non Empty</h1>" onChange={onChange} />);
    fireEvent.click(screen.getByTestId('html-template-dropdown'));
    const secondOption = await screen.findByTestId(`html-template-option-${HTML_STARTER_TEMPLATES[1].key}`);
    fireEvent.click(secondOption);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Simulate handshake + vb-sandbox-error messages (error + unhandledrejection + dedup + text-only XSS safety).
    const iframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    const postedToHost: any[] = [];
    const mockHostWindow = {
      postMessage: (msg: any, targetOrigin: string, transfer?: Transferable[]) => {
        postedToHost.push({ msg, targetOrigin, transfer });
      },
    } as any;
    Object.defineProperty(iframe, 'contentWindow', {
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
      initPort = postedToHost[0].transfer[0] as MessagePort;
      let capturedToken = '';
      let renderPayload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        renderPayload = ev.data;
        capturedToken = ev.data?.token || '';
      };
      await waitFor(() => {
        expect(renderPayload?.reportErrors).toBe(true);
      });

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
      livePort = postedToHost[1].transfer[0] as MessagePort;

      livePort.postMessage({
        type: 'vb-sandbox-error',
        version: 1,
        kind: 'error',
        message: 'ReferenceError: <script>alert(1)</script> is not defined',
        line: 14,
        column: 5,
        count: 1,
      });
      livePort.postMessage({
        type: 'vb-sandbox-error',
        version: 1,
        kind: 'error',
        message: 'ReferenceError: <script>alert(1)</script> is not defined',
        line: 14,
        column: 5,
        count: 2,
      });
      livePort.postMessage({
        type: 'vb-sandbox-error',
        version: 1,
        kind: 'unhandledrejection',
        message: 'Promise rejected intentionally',
        line: null,
        column: null,
        count: 1,
      });

      await waitFor(() => {
        expect(screen.getByTestId('html-console-count').textContent).toBe('2');
        expect(screen.getByTestId('html-console-list').textContent).toContain('Promise rejected intentionally');
        expect(screen.getByTestId('html-console-list').textContent).toContain('×2');
      });
      // Ensure message renders purely as text nodes, never injected DOM <script>.
      expect(screen.getByTestId('html-console-list').querySelector('script')).toBeNull();

      // Clicking Clear empties drawer; Reset clears on remount.
      fireEvent.click(screen.getByTestId('html-console-clear'));
      expect(screen.getByTestId('html-console-count').textContent).toBe('0');
    } finally {
      initPort?.close();
      livePort?.close();
    }
  });

  it('shows dark-adapt toggle only in dark admin theme and sends darkAdapt changes over livePort', async () => {
    vi.useRealTimers();
    mockState.navTheme = 'realDark';
    const onChange = vi.fn();

    render(<HtmlArticleEditor value="<div style='background:#fff'>White</div>" onChange={onChange} />);

    const darkBtn = screen.getByTestId('html-editor-dark-adapt-btn') as HTMLButtonElement;
    expect(darkBtn).toBeTruthy();
    expect(darkBtn.getAttribute('aria-pressed')).toBe('false');

    const iframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    const postedToHost: any[] = [];
    const mockHostWindow = {
      postMessage: (msg: any, targetOrigin: string, transfer?: Transferable[]) => {
        postedToHost.push({ msg, targetOrigin, transfer });
      },
    } as any;
    Object.defineProperty(iframe, 'contentWindow', {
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
      initPort = postedToHost[0].transfer[0] as MessagePort;
      let renderPayload: any = null;
      initPort.onmessage = (ev: MessageEvent) => {
        renderPayload = ev.data;
      };
      await waitFor(() => {
        expect(renderPayload?.darkAdapt).toBe('auto');
      });

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'vb-sandbox-mounted', token: renderPayload.token },
            source: mockHostWindow,
            origin: window.location.origin,
          }),
        );
        await Promise.resolve();
      });
      livePort = postedToHost[1].transfer[0] as MessagePort;
      const liveReceived: any[] = [];
      livePort.onmessage = (ev: MessageEvent) => {
        liveReceived.push(ev.data);
      };

      livePort.postMessage({
        type: 'vb-sandbox-adapt-state',
        effectiveAdapt: 'invert',
        autoDetected: true,
      });
      await waitFor(() => {
        expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
      });

      fireEvent.click(darkBtn);
      await waitFor(() => {
        expect(
          liveReceived.some((m) => m.type === 'vb-sandbox-theme' && m.darkAdapt === 'off'),
        ).toBe(true);
      });

      // Rapid double-click must toggle invert -> off -> invert optimistically instead of repeating off.
      livePort.postMessage({
        type: 'vb-sandbox-adapt-state',
        effectiveAdapt: 'invert',
        autoDetected: true,
      });
      await waitFor(() => {
        expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
      });
      liveReceived.length = 0;
      fireEvent.click(darkBtn);
      fireEvent.click(darkBtn);
      await waitFor(() => {
        expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
        expect(
          liveReceived.some((m) => m.type === 'vb-sandbox-theme' && m.darkAdapt === 'invert'),
        ).toBe(true);
      });
    } finally {
      initPort?.close();
      livePort?.close();
    }
  });

  it('closes the old livePort and restores loading state on duplicate vb-sandbox-boot for the same mount', async () => {
    vi.useRealTimers();
    const onChange = vi.fn();
    render(<HtmlArticleEditor value="<h1>Dup Boot</h1>" onChange={onChange} />);

    const iframe = document.querySelector('iframe.vb-html-editor-iframe') as HTMLIFrameElement;
    const postedToHost: any[] = [];
    const mockHostWindow = {
      postMessage: (msg: any, targetOrigin: string, transfer?: Transferable[]) => {
        postedToHost.push({ msg, targetOrigin, transfer });
      },
    } as any;
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: mockHostWindow,
    });

    const origClose = MessagePort.prototype.close;
    const closeSpy = vi.spyOn(MessagePort.prototype, 'close').mockImplementation(function (
      this: MessagePort,
    ) {
      return origClose.call(this);
    });

    const ports: MessagePort[] = [];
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
      const firstInitPort = postedToHost[0].transfer[0] as MessagePort;
      ports.push(firstInitPort);
      let token = '';
      firstInitPort.onmessage = (ev: MessageEvent) => {
        token = ev.data?.token || '';
      };
      await waitFor(() => {
        expect(token.length).toBeGreaterThanOrEqual(16);
      });

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'vb-sandbox-mounted', token },
            source: mockHostWindow,
            origin: window.location.origin,
          }),
        );
        await Promise.resolve();
      });
      const firstLivePort = postedToHost[1].transfer[0] as MessagePort;
      ports.push(firstLivePort);
      expect(document.querySelector('.vb-html-editor-loading')).toBeNull();

      closeSpy.mockClear();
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
      const secondInitPort = postedToHost[2].transfer[0] as MessagePort;
      ports.push(secondInitPort);

      // Loading indicator must reappear and the stale livePort must be closed before remount finishes.
      expect(document.querySelector('.vb-html-editor-loading')).toBeTruthy();
      expect(closeSpy).toHaveBeenCalledTimes(1);

      // Messages arriving on the stale livePort must be ignored.
      firstLivePort.postMessage({
        type: 'vb-sandbox-error',
        version: 1,
        kind: 'error',
        message: 'stale port error',
        line: 1,
        column: 1,
        count: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(screen.getByTestId('html-console-count').textContent).toBe('0');

      let secondToken = '';
      secondInitPort.onmessage = (ev: MessageEvent) => {
        secondToken = ev.data?.token || '';
      };
      await waitFor(() => {
        expect(secondToken).toBe(token);
      });

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'vb-sandbox-mounted', token: secondToken },
            source: mockHostWindow,
            origin: window.location.origin,
          }),
        );
        await Promise.resolve();
      });
      ports.push(postedToHost[3].transfer[0] as MessagePort);
      expect(document.querySelector('.vb-html-editor-loading')).toBeNull();
    } finally {
      ports.forEach((port) => port.close());
    }
  });
});
