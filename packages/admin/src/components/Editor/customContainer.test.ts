import { getProcessor } from 'bytemd';
import { describe, expect, it } from 'vitest';
import { customContainer } from './customContainer';

function renderWithCustomContainer(markdown: string): HTMLDivElement {
  const plugin = customContainer();
  const html = String(
    getProcessor({
      plugins: [plugin],
    }).processSync(markdown),
  );

  const markdownBody = document.createElement('div');
  markdownBody.innerHTML = html;

  plugin.viewerEffect?.({
    markdownBody,
    file: {} as any,
  });

  return markdownBody;
}

describe('Editor customContainer XSS protection', () => {
  it('renders directive title via textContent without executing script tags', () => {
    const markdownBody = renderWithCustomContainer(
      ':::info{title="<script>alert(1)</script>"}\nSafe body\n:::',
    );

    expect(markdownBody.querySelector('script')).toBeNull();

    const titleEl = markdownBody.querySelector('.custom-container-title');
    expect(titleEl).not.toBeNull();
    expect(titleEl?.className).toBe('custom-container-title info');
    expect(titleEl?.querySelector('svg')).not.toBeNull();
    expect(titleEl?.querySelector('span')?.textContent).toBe('<script>alert(1)</script>');
  });

  it('does not inject img or event handler attributes from directive title', () => {
    const markdownBody = renderWithCustomContainer(
      ':::warning{title="<img src=x onerror=alert(1)>"}\nWatch out\n:::',
    );

    expect(markdownBody.querySelector('img')).toBeNull();
    expect(markdownBody.querySelector('[onerror]')).toBeNull();
    expect(markdownBody.querySelector('.custom-container-title span')?.textContent).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('ignores prototype property names when resolving container icons', () => {
    const plugin = customContainer();
    const markdownBody = document.createElement('div');
    markdownBody.innerHTML = '<div class="custom-container toString" type="Plain title">Body</div>';

    plugin.viewerEffect?.({
      markdownBody,
      file: {} as any,
    });

    const titleEl = markdownBody.querySelector('.custom-container-title');
    expect(titleEl?.querySelector('svg')).toBeNull();
    expect(titleEl?.textContent).toBe('Plain title');
  });
});
