// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../api/getArticles', () => ({
  getTimelineArticlesByYear: vi.fn(async () => [
    { id: 6, pathname: 'pinned', createdAt: '2026-01-02', title: 'Pinned', top: 1 },
    { id: 7, pathname: 'winter', createdAt: '2026-01-08', title: 'Winter', tags: ['snow'] },
  ]),
}));

vi.mock('../components/Link', () => ({ default: 'a' }));

it('requests the initially visible year only once under strict effects', async () => {
  const { getTimelineArticlesByYear } = await import('../api/getArticles');
  const { default: TimelinePage } = await import('../components/TimelinePage');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      root.render(
        <React.StrictMode>
          <TimelinePage
            summaries={[
              { year: '2026', articleCount: 1 },
              { year: '2025', articleCount: 2 },
            ]}
            defaultExpanded
            openArticleLinksInNewWindow={false}
          />
        </React.StrictMode>,
      );
    });
    expect(getTimelineArticlesByYear).toHaveBeenCalledTimes(1);
    expect(getTimelineArticlesByYear).toHaveBeenCalledWith('2026');
  } finally {
    await act(async () => root.unmount());
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  }
});

it('loads only the opened year and keeps its dated article links cached across toggles', async () => {
  const { getTimelineArticlesByYear } = await import('../api/getArticles');
  const { default: TimelinePage } = await import('../components/TimelinePage');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <TimelinePage
          summaries={[
            { year: '2026', articleCount: 1 },
            { year: '2025', articleCount: 2 },
          ]}
          openArticleLinksInNewWindow
        />,
      );
    });
    const [recent, older] = Array.from(container.querySelectorAll('button'));
    expect(getTimelineArticlesByYear).not.toHaveBeenCalled();
    await act(async () => recent.click());
    expect(recent.getAttribute('aria-expanded')).toBe('true');
    expect(older.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('time')?.dateTime).toBe('2026-01-08');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/post/winter');
    expect(container.querySelector('a')?.target).toBe('_blank');
    await act(async () => recent.click());
    expect(container.querySelector('a')).toBeNull();
    await act(async () => recent.click());
    expect(container.textContent).toContain('Winter');
    expect(getTimelineArticlesByYear).toHaveBeenCalledWith('2026');
    expect(getTimelineArticlesByYear).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
