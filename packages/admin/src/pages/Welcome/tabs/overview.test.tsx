import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@umijs/max', () => {
  const push = vi.fn();
  (globalThis as typeof globalThis & { __welcomePushMock?: unknown }).__welcomePushMock = push;
  return {
    __esModule: true,
    history: { push },
    useModel: () => ({ initialState: { theme: 'light', settings: { navTheme: 'light' } } }),
    useAccess: () => ({}),
    Link: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  };
});

vi.mock('@/services/van-blog/api', () => ({
  __esModule: true,
  getWelcomeData: vi.fn(),
  getWelcomeInsights: vi.fn(),
}));

vi.mock('@/services/van-blog/useNum', () => ({
  __esModule: true,
  useNum: () => [5, () => undefined],
}));

vi.mock('@/components/NumSelect', () => ({
  default: () => <span data-testid="num-select" />,
}));

vi.mock('@ant-design/plots', () => ({
  __esModule: true,
  Area: () => <div data-testid="area-chart" />,
  Line: () => <div data-testid="line-chart" />,
}));

vi.mock('@/pages/Welcome/RecentComments', () => ({
  default: () => <div data-testid="recent-comments" />,
}));

vi.mock('@/pages/Welcome/theme', () => ({
  __esModule: true,
  useWelcomeThemePalette: () => ({
    isDark: false,
    textPrimary: '#111111',
    textSecondary: '#333333',
    textTertiary: '#555555',
    link: '#0b66d4',
    progressTrail: '#eeeeee',
    chartLabel: '#333333',
    chartGrid: '#dddddd',
    statisticText: '#111111',
    badgeNeutralBg: '#f4f4f5',
    badgeNeutralText: '#525252',
    roseLabel: '#ffffff',
    chartColors: {
      primary: ['#0b66d4', '#0956b5'],
      accent: ['#b45309', '#dc2626'],
      cyan: ['#0e7490', '#0b66d4'],
      success: ['#15803d', '#0e7490'],
      series: ['#0b66d4', '#0956b5', '#b45309', '#dc2626', '#0e7490', '#0b66d4', '#15803d', '#0e7490'],
    },
  }),
}));

const overviewFixture = {
  total: { articleNum: 12, wordCount: 24000 },
  viewer: {
    now: { visited: 340, viewer: 980 },
    add: { visited: 12, viewer: 30 },
    grid: {
      each: [
        { date: '2026-12-01', visited: 5, viewer: 8 },
        { date: '2026-12-02', visited: 6, viewer: 9 },
      ],
      total: [
        { date: '2026-12-01', visited: 300, viewer: 900 },
        { date: '2026-12-02', visited: 340, viewer: 980 },
      ],
    },
  },
};

const getPushMock = () =>
  (globalThis as typeof globalThis & {
    __welcomePushMock: { mockClear: () => void; mock: { calls: unknown[][] } };
  }).__welcomePushMock;

const mockOverviewPayload = async (payload: unknown, insightsPayload: unknown = null) => {
  const api = await import('@/services/van-blog/api');
  (
    api.getWelcomeData as unknown as { mockResolvedValue: (value: unknown) => void }
  ).mockResolvedValue({ data: payload });
  (
    api.getWelcomeInsights as unknown as { mockResolvedValue: (value: unknown) => void }
  ).mockResolvedValue({ data: insightsPayload });
};

let OverView: ComponentType;

beforeAll(async () => {
  OverView = (await import('./overview')).default;
}, 120000);

describe('Welcome overview bento panel', () => {
  beforeEach(async () => {
    getPushMock()?.mockClear();
    await mockOverviewPayload(overviewFixture);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows metrics and lets readers switch both trends with one date range', async () => {
    render(<OverView />);
    await screen.findByTestId('welcome-bento-quick-actions');
    expect(await screen.findByText('24000')).toBeTruthy();

    expect(screen.getByText('文章总数')).toBeTruthy();
    expect(screen.getByText('总字数')).toBeTruthy();
    expect(screen.getByText('总访客数')).toBeTruthy();
    expect(screen.getByText('总访问数')).toBeTruthy();
    expect(screen.getByText('340')).toBeTruthy();
    expect(screen.getByText('980')).toBeTruthy();

    expect(screen.queryByTestId('welcome-live-pulse')).toBeNull();
    expect(screen.getAllByTestId('num-select')).toHaveLength(1);
    expect(screen.getAllByTestId('area-chart')).toHaveLength(2);
    fireEvent.click(screen.getByText('\u8bbf\u95ee\u91cf'));
    expect(await screen.findAllByTestId('line-chart')).toHaveLength(2);
    expect(screen.queryByTestId('area-chart')).toBeNull();
    expect(screen.queryByText('创作评分')).toBeNull();
    expect(screen.queryByText('受欢迎度')).toBeNull();
    expect(screen.queryByText('创作力评估')).toBeNull();
  }, 30000);

  it('routes every bento quick action to its editor entry', async () => {
    render(<OverView />);
    await screen.findByTestId('welcome-bento-quick-actions');

    fireEvent.click(screen.getByTestId('welcome-quick-action-article'));
    fireEvent.click(screen.getByTestId('welcome-quick-action-draft'));
    fireEvent.click(screen.getByTestId('welcome-quick-action-moment'));
    fireEvent.click(screen.getByTestId('welcome-quick-action-mindmap'));

    expect(getPushMock().mock.calls.map((call) => call[0])).toEqual([
      '/article',
      '/draft',
      '/moment',
      '/mindmap',
    ]);
  }, 30000);

  it('shows a single recorded value without inventing a trend', async () => {
    await mockOverviewPayload({ viewer: { grid: { each: [overviewFixture.viewer.grid.each[0]] } } });
    render(<OverView />);
    const sample = await screen.findByTestId('welcome-sample');
    expect(sample.textContent).toContain('2026-12-01');
    expect(sample.textContent).toContain('5');
    fireEvent.click(screen.getByText('\u8bbf\u95ee\u91cf'));
    await waitFor(() => expect(sample.textContent).toContain('8'));
    expect(screen.queryByTestId('line-chart')).toBeNull();
  });

  it('stays safe when the overview payload is empty', async () => {
    await mockOverviewPayload({});

    render(<OverView />);

    await waitFor(() => expect(screen.getByText('文章总数')).toBeTruthy());
    expect(screen.getByTestId('welcome-bento-quick-actions')).toBeTruthy();
    expect(screen.queryByTestId('line-chart')).toBeNull();
    expect(screen.queryByTestId('area-chart')).toBeNull();
  }, 30000);

  it('renders content insights card and navigates cleanly when clicking top reacted article', async () => {
    await mockOverviewPayload(overviewFixture, {
      days: 7,
      publishedSeries: 2,
      totalPublishedSeries: 3,
      publishedWorks: 4,
      activeReactions: 19,
      periodReactions: 6,
      topReactedArticles: [
        {
          id: 42,
          title: 'Interactive Shader Guide',
          pathname: 'shader-guide',
          contentFormat: 'html',
          reactionCount: 11,
          periodReactionCount: 5,
          breakdown: { like: 6, fire: 3, idea: 1, celebrate: 1 },
          viewer: 320,
        },
      ],
      topViewedArticles: [
        {
          id: 42,
          title: 'Interactive Shader Guide',
          pathname: 'shader-guide',
          contentFormat: 'html',
          viewer: 320,
          visited: 180,
        },
      ],
    });

    render(<OverView />);

    await screen.findByTestId('welcome-content-insights');
    expect((await screen.findByTestId('insight-published-series')).textContent).toBe('2');
    expect(screen.getByTestId('insight-published-works').textContent).toBe('4');
    expect(screen.getByTestId('insight-active-reactions').textContent).toBe('19');

    fireEvent.click(screen.getByTestId('insight-top-reacted-42'));
    expect(getPushMock().mock.calls.map((call) => call[0])).toContain('/editor?type=article&id=42');
  }, 30000);
});
