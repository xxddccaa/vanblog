import { cleanup, render } from '@testing-library/react';
import DOMPurify from 'dompurify';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TerminalDisplay, { renderTerminalHtml } from './index';

describe('TerminalDisplay security sanitization', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('escapes HTML tags and event handlers in log lines so no XSS nodes are created', () => {
    const payload = '<img src=x onerror="alert(1)">\n<script>alert(2)</script>';
    const { container } = render(<TerminalDisplay content={payload} />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(container.textContent).toContain('<script>alert(2)</script>');
    expect(container.querySelectorAll('br')).toHaveLength(1);
  });

  it('preserves ANSI colors while escaping embedded HTML payloads', () => {
    const ansiPayload = '\x1b[31mERROR:\x1b[0m <img src=x onerror=alert(1)>';
    const { container } = render(<TerminalDisplay content={ansiPayload} />);

    const coloredSpan = container.querySelector('span');
    expect(coloredSpan).not.toBeNull();
    expect(coloredSpan?.textContent).toBe('ERROR:');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('ERROR: <img src=x onerror=alert(1)>');
  });

  it('sanitizes converted terminal HTML through DOMPurify', () => {
    const sanitizeSpy = vi.spyOn(DOMPurify, 'sanitize');
    const html = renderTerminalHtml('<img src=x onerror=alert(1)>');

    expect(sanitizeSpy).toHaveBeenCalledTimes(1);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});
