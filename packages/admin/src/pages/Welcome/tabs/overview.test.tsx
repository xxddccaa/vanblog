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
  getWelcomeAreaFill: () => 'url(#welcome-area)',
  getWelcomeAxisStyle: () => ({ label: { style: {} } }),
  useWelcomeThemePalette: () => ({
    isDark: false,
    textPrimary: '#111111',
    textSecondary: '#333333',
    textTertiary: '#555555',
    link: '#0b66d4',
    progressTrail: '#eeeeee',
    chartLabel: '#333333',
    chartGrid: '#dddddd',
    chartAreaBase: '#ffffff',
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

const mockOverviewPayload = async (payload: unknown) => {
  const api = await import('@/services/van-blog/api');
  (
    api.getWelcomeData as unknown as { mockResolvedValue: (value: unknown) => void }
  ).mockResolvedValue({ data: payload });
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

  it('renders KPI metrics and the live status pulse', async () => {
    render(<OverView />);
    await screen.findByTestId('welcome-bento-quick-actions');
    expect(await screen.findByText('24000')).toBeTruthy();

    expect(screen.getByText('文章总数')).toBeTruthy();
    expect(screen.getByText('总字数')).toBeTruthy();
    expect(screen.getByText('总访客数')).toBeTruthy();
    expect(screen.getByText('总访问数')).toBeTruthy();
    expect(screen.getByText('340')).toBeTruthy();
    expect(screen.getByText('980')).toBeTruthy();

    const livePulse = screen.getByTestId('welcome-live-pulse');
    expect(livePulse).toBeTruthy();
    expect(livePulse.textContent).toContain('实时数据同步中');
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

  it('stays safe when the overview payload is empty', async () => {
    await mockOverviewPayload({});

    render(<OverView />);

    await waitFor(() => expect(screen.getByText('文章总数')).toBeTruthy());
    expect(screen.getByTestId('welcome-bento-quick-actions')).toBeTruthy();
    expect(screen.getByTestId('welcome-live-pulse')).toBeTruthy();
    expect(screen.queryByTestId('area-chart')).toBeNull();
  }, 30000);
});