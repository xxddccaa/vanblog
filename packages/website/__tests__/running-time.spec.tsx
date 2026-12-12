// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RunningTime from '../components/RunningTime';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('RunningTime component', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('renders nothing during SSR or when disabled to avoid partial placeholder text', () => {
    const disabledHtml = renderToStaticMarkup(
      React.createElement(RunningTime, {
        since: '2024-01-01T00:00:00.000Z',
        showRunningTime: 'false',
      }),
    );
    expect(disabledHtml).toBe('');

    const ssrEnabledHtml = renderToStaticMarkup(
      React.createElement(RunningTime, {
        since: '2024-01-01T00:00:00.000Z',
        showRunningTime: 'true',
      }),
    );
    expect(ssrEnabledHtml).toBe('');
  });

  it('populates and updates the running duration with tabular-nums after client mount', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-02T03:04:05.000Z'));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(RunningTime, {
          since: '2026-01-01T00:00:00.000Z',
          showRunningTime: 'true',
        }),
      );
    });

    const p = container.querySelector('p');
    expect(p).toBeTruthy();
    expect(p?.className).toContain('tabular-nums');
    expect(p?.textContent).toContain('1天3小时4分5秒');

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(p?.textContent).toContain('1天3小时4分7秒');

    await act(async () => {
      root.unmount();
    });
  });
});
