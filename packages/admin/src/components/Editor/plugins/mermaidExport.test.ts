import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const messageError = vi.fn();

vi.mock('antd', () => ({
  message: {
    error: (...args: unknown[]) => messageError(...args),
  },
}));

type MermaidExportModule = typeof import('./mermaidExport');
let customMermaidExportPlugin: MermaidExportModule['customMermaidExportPlugin'];
let downloadMermaidPng: MermaidExportModule['downloadMermaidPng'];
let downloadMermaidSvg: MermaidExportModule['downloadMermaidSvg'];
let enhanceMermaidExportControls: MermaidExportModule['enhanceMermaidExportControls'];

beforeAll(async () => {
  const mod = await import('./mermaidExport');
  customMermaidExportPlugin = mod.customMermaidExportPlugin;
  downloadMermaidPng = mod.downloadMermaidPng;
  downloadMermaidSvg = mod.downloadMermaidSvg;
  enhanceMermaidExportControls = mod.enhanceMermaidExportControls;
});

class MockImage {
  onload: null | (() => void) = null;
  onerror: null | (() => void) = null;

  set src(_value: string) {
    queueMicrotask(() => {
      this.onload?.();
    });
  }
}

function createMermaidFixture(withSvg = true) {
  const markdownBody = document.createElement('div');
  markdownBody.className = 'markdown-body';
  markdownBody.style.backgroundColor = 'rgb(250, 250, 250)';

  const container = document.createElement('div');
  container.className = 'bytemd-mermaid';
  markdownBody.appendChild(container);

  if (withSvg) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 120 80');
    container.appendChild(svg);
  }

  document.body.appendChild(markdownBody);
  return { markdownBody, container };
}

describe('admin mermaid export plugin', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalImage = globalThis.Image;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:admin-mermaid-export');
    URL.revokeObjectURL = vi.fn();
    globalThis.Image = MockImage as unknown as typeof Image;
    const mockContext = {
      fillStyle: '',
      fillRect: vi.fn() as unknown as CanvasRenderingContext2D['fillRect'],
      drawImage: vi.fn() as unknown as CanvasRenderingContext2D['drawImage'],
    } as unknown as CanvasRenderingContext2D;

    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => mockContext,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(
      () => 'data:image/png;base64,exported',
    ) as typeof HTMLCanvasElement.prototype.toDataURL;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.Image = originalImage;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
    messageError.mockReset();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('injects one PNG button and one SVG button for each rendered Mermaid chart', () => {
    const { markdownBody, container } = createMermaidFixture(true);

    enhanceMermaidExportControls(markdownBody, 'light');
    enhanceMermaidExportControls(markdownBody, 'light');

    expect(container.querySelectorAll('.vb-mermaid-toolbar')).toHaveLength(1);
    expect(container.querySelector('[data-format="png"]')).toBeTruthy();
    expect(container.querySelector('[data-format="svg"]')).toBeTruthy();
  });

  it('observes dynamically rendered Mermaid SVGs via the ByteMD plugin', async () => {
    const { markdownBody, container } = createMermaidFixture(false);
    const plugin = customMermaidExportPlugin('dark');

    plugin.viewerEffect?.({ markdownBody } as never);
    expect(container.querySelector('.vb-mermaid-toolbar')).toBeNull();

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 64 48');
    container.appendChild(svg);

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.querySelectorAll('.vb-mermaid-toolbar')).toHaveLength(1);
  });

  it('downloads SVG and PNG from the rendered Mermaid svg', async () => {
    const { container } = createMermaidFixture(true);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadMermaidSvg(container, 'light');
    await downloadMermaidPng(container, 'dark');

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/png');
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('reports export failures through antd message.error', async () => {
    const { markdownBody, container } = createMermaidFixture(true);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null);

    enhanceMermaidExportControls(markdownBody, 'light');
    const pngButton = container.querySelector<HTMLButtonElement>('[data-format="png"]');
    pngButton?.click();

    const deadline = Date.now() + 2000;
    while (messageError.mock.calls.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(errorSpy).toHaveBeenCalled();
    expect(messageError).toHaveBeenCalledWith('PNG 导出失败，请优先导出 SVG');
  });
});
