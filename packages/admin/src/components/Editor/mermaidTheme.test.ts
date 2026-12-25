import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const renderMock = vi.fn();
const initializeMock = vi.fn();

vi.mock('mermaid', () => ({
  default: {
    initialize: initializeMock,
    render: renderMock,
  },
}));

describe('Editor customMermaidPlugin SVG sanitization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sanitizes malicious SVG markup returned by mermaid before inserting into the DOM', async () => {
    renderMock.mockResolvedValueOnce({
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">',
        '<script>alert(1)</script>',
        '<style>body { display: none; }</style>',
        '<rect width="40" height="20" onload="alert(2)" onclick="alert(3)" />',
        '<foreignObject width="50" height="20"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(4)" /></body></foreignObject>',
        '<a xlink:href="javascript:alert(5)"><text x="10" y="10">Safe label</text></a>',
        '</svg>',
      ].join(''),
    });

    const { customMermaidPlugin } = await import('./mermaidTheme');
    const plugin = customMermaidPlugin('light');

    const markdownBody = document.createElement('div');
    markdownBody.innerHTML = '<pre><code class="language-mermaid">graph TD\nA --> B</code></pre>';

    plugin.viewerEffect?.({
      markdownBody,
      file: {} as any,
    });

    await waitFor(() => {
      expect(markdownBody.querySelector('.bytemd-mermaid')).not.toBeNull();
    });

    const container = markdownBody.querySelector('.bytemd-mermaid') as HTMLElement;
    expect(initializeMock).toHaveBeenCalledTimes(1);
    expect(initializeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: 'strict',
        htmlLabels: false,
        flowchart: { htmlLabels: false },
      }),
    );
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('rect')).not.toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('foreignObject')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('rect')?.getAttribute('onload')).toBeNull();
    expect(container.querySelector('rect')?.getAttribute('onclick')).toBeNull();
    expect(container.innerHTML).not.toMatch(/javascript:|onerror|onload|onclick/i);
  });

  it('configures strict security and disables htmlLabels for both light and dark modes', async () => {
    const { getMermaidConfig } = await import('./mermaidTheme');

    for (const mode of ['light', 'dark'] as const) {
      const config = getMermaidConfig(mode);
      expect(config.securityLevel).toBe('strict');
      expect(config.htmlLabels).toBe(false);
      expect(config.flowchart).toEqual({ htmlLabels: false });
    }
  });
});
