// @vitest-environment jsdom
import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => React.createElement('a', { href, ...rest }, children),
}));

import ErrorPage from '../app/error';
import GlobalError from '../app/global-error';

describe('App Router error boundaries and robots.txt', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders route error boundary with a retry button that calls reset', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reset = vi.fn();
    const error = Object.assign(new Error('Upstream 503'), { digest: 'err-digest-123' });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(ErrorPage, { error, reset }));
    });

    const alertRegion = container.querySelector('[role="alert"]');
    expect(alertRegion).not.toBeNull();
    expect(container.textContent).toContain('页面加载遇到了一点问题');
    expect(container.textContent).toContain('err-digest-123');
    expect(container.textContent).not.toContain('Upstream 503');
    expect(container.querySelector('a[href="/"]')).not.toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalled();

    const retryButton = container.querySelector('button[type="button"]') as HTMLButtonElement | null;
    expect(retryButton).not.toBeNull();
    expect(retryButton?.textContent).toContain('重试');

    await act(async () => {
      retryButton!.click();
    });
    expect(reset).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('renders global error boundary with html/body shell and retry action', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reset = vi.fn();
    const error = Object.assign(new Error('Root layout failed'), { digest: 'global-99' });

    const markup = renderToStaticMarkup(React.createElement(GlobalError, { error, reset }));
    expect(markup).toContain('<html lang="zh-Hans">');
    expect(markup).toContain('<body');
    expect(markup).toContain('站点暂时无法加载');
    expect(markup).toContain('global-99');
    expect(markup).toContain('href="/"');
    expect(markup).toContain('重试');

    // Mount into a detached document fragment via a temporary container to verify button click wiring.
    const parsedDoc = document.implementation.createHTMLDocument('global-error');
    const root = createRoot(parsedDoc.documentElement);
    await act(async () => {
      root.render(React.createElement(GlobalError, { error, reset }));
    });
    expect(consoleErrorSpy).toHaveBeenCalled();

    const retryButton = parsedDoc.querySelector('button[type="button"]') as HTMLButtonElement | null;
    expect(retryButton).not.toBeNull();
    await act(async () => {
      retryButton!.click();
    });
    expect(reset).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('removes misspelled public/robot.txt and blocks /preview/ and /sandbox/ in public/robots.txt', () => {
    const publicDir = path.resolve(__dirname, '../public');
    expect(fs.existsSync(path.join(publicDir, 'robot.txt'))).toBe(false);

    const robotsContent = fs.readFileSync(path.join(publicDir, 'robots.txt'), 'utf8');
    expect(robotsContent).toContain('Disallow: /api/');
    expect(robotsContent).toContain('Disallow: /admin/');
    expect(robotsContent).toContain('Disallow: /preview/');
    expect(robotsContent).toContain('Disallow: /sandbox/');
    expect(robotsContent).toMatch(/Sitemap:/i);
  });
});
