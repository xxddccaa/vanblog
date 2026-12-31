import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tabKeys = [
  'category',
  'tag',
  'donateInfo',
  'links',
  'socials',
  'viewer',
  'menuConfig',
  'aiTagging',
  'articleManager',
  'music',
] as const;

type DataManageLoads = Record<(typeof tabKeys)[number], number>;

const createEmptyLoads = (): DataManageLoads => ({
  category: 0,
  tag: 0,
  donateInfo: 0,
  links: 0,
  socials: 0,
  viewer: 0,
  menuConfig: 0,
  aiTagging: 0,
  articleManager: 0,
  music: 0,
});

const getDataManageLoads = () =>
  (globalThis as typeof globalThis & { __dataManageLoads: DataManageLoads }).__dataManageLoads;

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
  Spin: () => <div data-testid="data-manage-spin" />,
}));

vi.mock('./tabs/Category', () => {
  getDataManageLoads().category += 1;
  return { default: () => <div data-testid="category-tab" /> };
});
vi.mock('./tabs/Tag', () => {
  getDataManageLoads().tag += 1;
  return { default: () => <div data-testid="tag-tab" /> };
});
vi.mock('./tabs/Donate', () => {
  getDataManageLoads().donateInfo += 1;
  return { default: () => <div data-testid="donate-tab" /> };
});
vi.mock('./tabs/Link', () => {
  getDataManageLoads().links += 1;
  return { default: () => <div data-testid="links-tab" /> };
});
vi.mock('./tabs/Social', () => {
  getDataManageLoads().socials += 1;
  return { default: () => <div data-testid="socials-tab" /> };
});
vi.mock('./tabs/Viewer', () => {
  getDataManageLoads().viewer += 1;
  return { default: () => <div data-testid="viewer-tab" /> };
});
vi.mock('./tabs/Menu', () => {
  getDataManageLoads().menuConfig += 1;
  return { default: () => <div data-testid="menu-tab" /> };
});
vi.mock('./tabs/AITagging', () => {
  getDataManageLoads().aiTagging += 1;
  return { default: () => <div data-testid="ai-tagging-tab" /> };
});
vi.mock('./tabs/ArticleManager', () => {
  getDataManageLoads().articleManager += 1;
  return { default: () => <div data-testid="article-manager-tab" /> };
});
vi.mock('./tabs/Music', () => {
  getDataManageLoads().music += 1;
  return { default: () => <div data-testid="music-tab" /> };
});

describe('DataManage lazy tab loading', () => {
  beforeEach(() => {
    vi.resetModules();
    (globalThis as typeof globalThis & { __dataManageLoads: DataManageLoads }).__dataManageLoads =
      createEmptyLoads();
  });

  afterEach(() => {
    cleanup();
  });

  it('loads only the default category tab on mount and fetches other tabs on demand', async () => {
    const { default: DataManage } = await import('./index');
    render(<DataManage />);

    expect(await screen.findByTestId('category-tab')).not.toBeNull();
    expect(getDataManageLoads()).toEqual({
      ...createEmptyLoads(),
      category: 1,
    });

    fireEvent.click(screen.getByRole('button', { name: '标签管理' }));
    expect(await screen.findByTestId('tag-tab')).not.toBeNull();
    await waitFor(() =>
      expect(getDataManageLoads()).toEqual({
        ...createEmptyLoads(),
        category: 1,
        tag: 1,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'AI打标' }));
    expect(await screen.findByTestId('ai-tagging-tab')).not.toBeNull();
    expect(getDataManageLoads()).toEqual({
      ...createEmptyLoads(),
      category: 1,
      tag: 1,
      aiTagging: 1,
    });
  });

  it('renders an error fallback when a tab loader fails and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: DataManage } = await import('./index');
    const CategoryStub = () => <div data-testid="category-recovered" />;
    const TagStub = () => <div data-testid="tag-recovered" />;
    const tagLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('tag chunk failed'))
      .mockResolvedValueOnce({ default: TagStub });

    const tabLoaders = Object.fromEntries(
      tabKeys.map((key) => {
        if (key === 'category') {
          return [key, vi.fn().mockResolvedValue({ default: CategoryStub })];
        }
        if (key === 'tag') {
          return [key, tagLoader];
        }
        return [key, vi.fn().mockResolvedValue({ default: () => null })];
      }),
    );

    render(<DataManage tabLoaders={tabLoaders as any} />);
    expect(await screen.findByTestId('category-recovered')).not.toBeNull();
    expect(tagLoader).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '标签管理' }));
    expect(await screen.findByTestId('data-manage-tab-error')).not.toBeNull();
    expect(tagLoader).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('tag-recovered')).not.toBeNull();
    expect(tagLoader).toHaveBeenCalledTimes(2);
  });
});
