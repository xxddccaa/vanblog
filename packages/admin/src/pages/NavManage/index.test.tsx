import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tabKeys = ['tools', 'categories', 'icons'] as const;

type NavManageLoads = Record<(typeof tabKeys)[number], number>;

const createEmptyLoads = (): NavManageLoads => ({
  tools: 0,
  categories: 0,
  icons: 0,
});

const getNavManageLoads = () =>
  (globalThis as typeof globalThis & { __navManageLoads: NavManageLoads }).__navManageLoads;

vi.mock('@/services/van-blog/useAdminResponsive', () => ({
  default: () => ({ mobile: false }),
}));

vi.mock('@/services/van-blog/useTab', async () => {
  const ReactModule = await import('react');
  return {
    useTab: (initial: string) => ReactModule.useState(initial),
  };
});

vi.mock('@/components/ResponsivePageTabs', () => ({
  default: () => null,
  toPageContainerTabList: (items: Array<{ key: string; label: string }>) =>
    items.map((item) => ({ key: item.key, tab: item.label })),
}));

vi.mock('@ant-design/pro-layout', () => ({
  PageContainer: ({ children, tabList, onTabChange }: any) => (
    <div>
      <nav>
        {(tabList || []).map((item: any) => (
          <button key={item.key} type="button" onClick={() => onTabChange(item.key)}>
            {item.tab}
          </button>
        ))}
      </nav>
      {children}
    </div>
  ),
}));

vi.mock('antd', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  Spin: () => <div data-testid="nav-manage-spin" />,
}));

vi.mock('./tabs/NavTool', () => {
  getNavManageLoads().tools += 1;
  return { default: () => <div data-testid="nav-tools-tab" /> };
});
vi.mock('./tabs/NavCategory', () => {
  getNavManageLoads().categories += 1;
  return { default: () => <div data-testid="nav-categories-tab" /> };
});
vi.mock('./tabs/NavIcon', () => {
  getNavManageLoads().icons += 1;
  return { default: () => <div data-testid="nav-icons-tab" /> };
});

describe('NavManage lazy tab loading', () => {
  beforeEach(() => {
    vi.resetModules();
    (globalThis as typeof globalThis & { __navManageLoads: NavManageLoads }).__navManageLoads =
      createEmptyLoads();
  });

  afterEach(() => {
    cleanup();
  });

  it('loads only the default tools tab on mount and fetches other nav tabs on demand', async () => {
    const { default: NavManage } = await import('./index');
    render(<NavManage />);

    expect(await screen.findByTestId('nav-tools-tab')).not.toBeNull();
    expect(getNavManageLoads()).toEqual({
      ...createEmptyLoads(),
      tools: 1,
    });

    fireEvent.click(screen.getByRole('button', { name: '分类管理' }));
    expect(await screen.findByTestId('nav-categories-tab')).not.toBeNull();
    await waitFor(() =>
      expect(getNavManageLoads()).toEqual({
        ...createEmptyLoads(),
        tools: 1,
        categories: 1,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '图标管理' }));
    expect(await screen.findByTestId('nav-icons-tab')).not.toBeNull();
    expect(getNavManageLoads()).toEqual({
      ...createEmptyLoads(),
      tools: 1,
      categories: 1,
      icons: 1,
    });
  });

  it('renders an error fallback when a tab loader fails and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: NavManage } = await import('./index');
    const ToolsStub = () => <div data-testid="tools-recovered" />;
    const IconsStub = () => <div data-testid="icons-recovered" />;
    const iconsLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('icons chunk failed'))
      .mockResolvedValueOnce({ default: IconsStub });

    const tabLoaders = {
      tools: vi.fn().mockResolvedValue({ default: ToolsStub }),
      categories: vi.fn().mockResolvedValue({ default: () => null }),
      icons: iconsLoader,
    };

    render(<NavManage tabLoaders={tabLoaders} />);
    expect(await screen.findByTestId('tools-recovered')).not.toBeNull();
    expect(iconsLoader).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '图标管理' }));
    expect(await screen.findByTestId('nav-manage-tab-error')).not.toBeNull();
    expect(iconsLoader).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('icons-recovered')).not.toBeNull();
    expect(iconsLoader).toHaveBeenCalledTimes(2);
  });
});
