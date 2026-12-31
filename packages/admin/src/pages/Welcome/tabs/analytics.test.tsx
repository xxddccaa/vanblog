import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/van-blog/api', () => ({ getWelcomeData: vi.fn() }));
vi.mock('@/services/van-blog/tool', () => ({ getRecentTimeDes: () => '5 min ago' }));
vi.mock('@/services/van-blog/useNum', () => ({ useNum: () => [15, () => undefined] }));
vi.mock('@/components/NumSelect', () => ({ default: () => null }));
vi.mock('@ant-design/plots', () => ({
  Column: ({ data, axis, xAxis, yAxis }: { data: unknown[]; axis?: unknown; xAxis?: unknown; yAxis?: unknown }) => (
    <div
      data-testid="column-chart"
      data-count={data.length}
      data-has-v2-axis={axis ? 'true' : 'false'}
      data-has-v1-axis={xAxis || yAxis ? 'true' : 'false'}
    />
  ),
  Pie: ({ scale, statistic }: { scale?: unknown; statistic?: unknown }) => (
    <div
      data-testid="pie-chart"
      data-has-v2-scale={scale ? 'true' : 'false'}
      data-has-v1-statistic={statistic ? 'true' : 'false'}
    />
  ),
  Rose: ({ colorField, seriesField }: { colorField?: string; seriesField?: string }) => (
    <div
      data-testid="rose-chart"
      data-color-field={colorField || ''}
      data-has-v1-series={seriesField ? 'true' : 'false'}
    />
  ),
}));
vi.mock('@/pages/Welcome/theme', () => ({
  getWelcomeAxisStyle: () => ({ labelFill: '#333' }),
  getWelcomeLegendStyle: () => ({ color: { position: 'bottom' } }),
  useWelcomeThemePalette: () => ({
    chartColors: {
      accent: ['#654321'],
      series: ['#123456', '#654321', '#008844'],
    },
  }),
}));

type Tab = ComponentType<{ compact?: boolean }>;
let Viewer: Tab;
let Article: Tab;

beforeAll(async () => {
  Viewer = (await import('./viewer')).default;
  Article = (await import('./article')).default;
}, 120000);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mockPayload = async (data: unknown) => {
  const { getWelcomeData } = await import('@/services/van-blog/api');
  (getWelcomeData as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue({
    data,
  });
};

it('uses the selected ranking size for the desktop traffic chart', async () => {
  await mockPayload({
    topViewer: Array.from({ length: 15 }, (_, index) => ({
      id: index,
      title: `Post ${index}`,
      viewer: 100 - index,
      visited: 20 - index,
    })),
  });
  render(<Viewer />);
  expect((await screen.findByTestId('column-chart')).getAttribute('data-count')).toBe('15');
});

describe.each([false, true])('Welcome analytics with compact=%s', (compact) => {
  it('shows measured traffic, recent activity and themed rankings without inferred scores', async () => {
    await mockPayload({
      totalVisited: 40,
      totalViewer: 125,
      maxArticleVisited: 17,
      maxArticleViewer: 52,
      siteLastVisitedTime: '2026-12-01T12:00:00Z',
      siteLastVisitedPathname: '/latest',
      topViewer: [{ id: 42, pathname: 'popular-slug', title: 'Popular post', viewer: 52, visited: 17 }],
      topVisitedPaths: [{ pathname: '/archive', viewer: 21, visited: 12 }],
    });

    const { container } = render(<Viewer compact={compact} />);
    expect((await screen.findByText('Popular post')).getAttribute('href')).toBe('/post/popular-slug');
    expect(screen.getByText('/latest').getAttribute('href')).toBe('/latest');
    expect(screen.getByText('5 min ago')).toBeTruthy();
    for (const count of ['40', '125', '17', '52']) {
      expect(screen.getByText(count)).toBeTruthy();
    }
    expect(container.textContent).not.toMatch(
      /访客质量|忠诚度|回访|平均互动|平均页面停留|峰值表现/,
    );
    expect(screen.getByText('人均访问 3.13 次')).toBeTruthy();
    expect(screen.getByText('访客数 / 访问数 32%')).toBeTruthy();
    if (compact) {
      fireEvent.click(screen.getByText('热门路径'));
    } else {
      expect(screen.getByTestId('column-chart')).toBeTruthy();
    }
    expect(screen.getByText('/archive')).toBeTruthy();
    for (const badge of screen.getAllByText('1')) {
      expect(badge.style.background).toBe('rgb(18, 52, 86)');
    }
  }, 30000);

  it('omits undefined ratios when there is no traffic', async () => {
    await mockPayload({ totalVisited: 0, totalViewer: 0, siteLastVisitedPathname: '/empty' });
    const { container } = render(<Viewer compact={compact} />);
    await screen.findByText('/empty');
    expect(screen.queryByTestId('column-chart')).toBeNull();
    expect(container.textContent).not.toMatch(/NaN|Infinity|人均访问|访客数 \/ 访问数|忠诚度/);
  });

  it('keeps article metrics and charts without repeating the desktop summary', async () => {
    await mockPayload({
      articleNum: 12,
      wordNum: 24000,
      categoryNum: 3,
      tagNum: 7,
      categoryPieData: [{ type: 'News', value: 12 }],
      columnData: [{ type: 'Notes', value: 4 }],
    });
    render(<Article compact={compact} />);
    expect(await screen.findByText('24000')).toBeTruthy();
    expect(screen.getByText('平均 2000 字/篇')).toBeTruthy();
    expect(screen.getByText('平均 4 篇/分类')).toBeTruthy();
    expect(screen.getByTestId('pie-chart').getAttribute('data-has-v2-scale')).toBe('true');
    expect(screen.getByTestId('pie-chart').getAttribute('data-has-v1-statistic')).toBe('false');
    expect(screen.queryByText('内容概况')).toBeNull();
    if (compact) {
      expect(screen.getByText('Notes')).toBeTruthy();
    } else {
      const columnChart = screen.getByTestId('column-chart');
      expect(columnChart.getAttribute('data-has-v2-axis')).toBe('true');
      expect(columnChart.getAttribute('data-has-v1-axis')).toBe('false');
      const roseChart = screen.getByTestId('rose-chart');
      expect(roseChart.getAttribute('data-color-field')).toBe('type');
      expect(roseChart.getAttribute('data-has-v1-series')).toBe('false');
    }
  });
});
