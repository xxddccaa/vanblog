import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { compileStyleConfig, DEFAULT_STYLE_CONFIG } from '@vanblog/style-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import proxy from '../../../config/proxy';
import PreviewPanel from './PreviewPanel';

const compiled = compileStyleConfig(DEFAULT_STYLE_CONFIG);
const custom = compileStyleConfig({
  ...compiled.config,
  customTokens: { dark: { bg: '#181923' } },
});
const ready = { type: 'vanblog:style-preview:ready' };
const origin = window.location.origin;

afterEach(cleanup);

function renderPanel() {
  const props = { compiled, onPreviewModeChange: vi.fn(), siteName: 'Initial' };
  const result = render(<PreviewPanel {...props} previewMode="light" />);
  const frame = screen.getByTestId('style-workbench-live-preview') as HTMLIFrameElement;
  const stage = screen.getByTestId('style-workbench-viewport');
  return { ...result, props, frame, stage };
}

describe('PreviewPanel', () => {
  it('replies only to the embedded preview and sends the latest draft on every ready and load', () => {
    const { frame, props, rerender, unmount } = renderPanel();
    const source = frame.contentWindow!;
    const send = vi.spyOn(source, 'postMessage').mockImplementation(() => {});
    const dispatch = (overrides: MessageEventInit = {}) =>
      fireEvent(window, new MessageEvent('message', { origin, source, data: ready, ...overrides }));

    dispatch({ origin: 'https://other.example' });
    dispatch({ source: window });
    dispatch({ source: null });
    dispatch({ data: null });
    dispatch({ data: { type: 'vanblog:style-preview:update' } });
    expect(send).not.toHaveBeenCalled();

    dispatch();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      {
        type: 'vanblog:style-preview:update',
        config: compiled.config,
        mode: 'light',
        view: 'home',
        siteName: 'Initial',
      },
      origin,
    );

    rerender(<PreviewPanel {...props} compiled={custom} previewMode="dark" siteName="Edited" />);
    const post = screen.getAllByRole('radio').at(-1)!;
    fireEvent.click(post);
    const draft = {
      type: 'vanblog:style-preview:update',
      config: custom.config,
      mode: 'dark',
      view: 'post',
      siteName: 'Edited',
    };
    expect(send).toHaveBeenLastCalledWith(draft, origin);
    send.mockClear();
    dispatch({ source: window });
    dispatch({ origin: 'https://other.example' });
    expect(send).not.toHaveBeenCalled();
    fireEvent.load(frame);
    dispatch();
    dispatch();
    expect(send.mock.calls).toEqual([
      [draft, origin],
      [draft, origin],
      [draft, origin],
    ]);
    unmount();
    dispatch();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('uses the active compiled background around the frame, including custom dark colors', () => {
    const { frame, stage, props, rerender } = renderPanel();
    rerender(<PreviewPanel {...props} compiled={custom} previewMode="dark" />);
    expect(stage.style.backgroundColor).toBe('rgb(24, 25, 35)');
    expect(frame.style.backgroundColor).toBe(stage.style.backgroundColor);
    rerender(<PreviewPanel {...props} previewMode="light" />);
    expect(stage.style.backgroundColor).not.toBe('rgb(24, 25, 35)');
    expect(frame.style.backgroundColor).toBe(stage.style.backgroundColor);
  });

  it('keeps real viewport widths and a useful scaled height in a narrow column', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    const { frame, stage } = renderPanel();
    const [, , desktop, tablet, mobile] = screen.getAllByRole('radio');
    for (const [control, width] of [
      [desktop, 1440],
      [tablet, 768],
      [mobile, 390],
    ] as const) {
      fireEvent.click(control);
      expect(frame.style.width).toBe(`${width}px`);
      const scale = 360 / width;
      expect(frame.style.transform).toBe(`scale(${scale})`);
      const visibleHeight = parseFloat(stage.style.height);
      expect(visibleHeight).toBeGreaterThanOrEqual(420);
      const scaledHeight = parseFloat(frame.style.height) * scale;
      expect(scaledHeight).toBeGreaterThanOrEqual(visibleHeight);
      expect(scaledHeight).toBeLessThan(visibleHeight + 1);
    }
  });

  it('fits a resized column without upscaling or replacing the iframe', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    try {
      const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720);
      const { frame } = renderPanel();
      expect(frame.style.transform).toBe('scale(0.5)');
      width.mockReturnValue(1600);
      fireEvent(window, new Event('resize'));
      expect(screen.getByTestId('style-workbench-live-preview')).toBe(frame);
      expect(frame.style.transform).toBe('scale(1)');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('routes the preview and its website assets through the standalone admin origin', () => {
    const { frame } = renderPanel();
    expect(frame.getAttribute('src')).toBe('/preview/theme');
    for (const path of [
      '/preview/theme',
      '/_next/',
      '/markdown-themes/',
      '/logo.svg',
      '/fonts/preset/',
    ]) {
      expect(proxy.dev[path]).toMatchObject({
        target: 'http://localhost:3001',
        changeOrigin: true,
      });
    }
    expect(proxy.dev['/static/'].target).toBe('http://localhost:3000');
  });
});
