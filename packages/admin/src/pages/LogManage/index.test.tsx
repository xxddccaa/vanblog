import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tabKeys = ['system', 'pipeline', 'login', 'apiToken'] as const;

type LogManageLoads = Record<(typeof tabKeys)[number], number>;

const createEmptyLoads = (): LogManageLoads => ({
  system: 0,
  pipeline: 0,
  login: 0,
  apiToken: 0,
});

const getLogManageLoads = () =>
  (globalThis as typeof globalThis & { __logManageLoads: LogManageLoads }).__logManageLoads;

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
  Spin: () => <div data-testid="log-manage-spin" />,
}));

vi.mock('./tabs/System', () => {
  getLogManageLoads().system += 1;
  return { default: () => <div data-testid="system-log-tab" /> };
});
vi.mock('./tabs/Pipeline', () => {
  getLogManageLoads().pipeline += 1;
  return { default: () => <div data-testid="pipeline-log-tab" /> };
});
vi.mock('./tabs/Login', () => {
  getLogManageLoads().login += 1;
  return { default: () => <div data-testid="login-log-tab" /> };
});
vi.mock('./tabs/ApiTokenAudit', () => {
  getLogManageLoads().apiToken += 1;
  return { default: () => <div data-testid="api-token-log-tab" /> };
});

describe('LogManage lazy tab loading', () => {
  beforeEach(() => {
    vi.resetModules();
    (globalThis as typeof globalThis & { __logManageLoads: LogManageLoads }).__logManageLoads =
      createEmptyLoads();
  });

  afterEach(() => {
    cleanup();
  });

  it('loads only the default system tab on mount and fetches other log tabs on demand', async () => {
    const { default: LogManage } = await import('./index');
    render(<LogManage />);

    expect(await screen.findByTestId('system-log-tab')).not.toBeNull();
    expect(getLogManageLoads()).toEqual({
      ...createEmptyLoads(),
      system: 1,
    });

    fireEvent.click(screen.getByRole('button', { name: '登录日志' }));
    expect(await screen.findByTestId('login-log-tab')).not.toBeNull();
    await waitFor(() =>
      expect(getLogManageLoads()).toEqual({
        ...createEmptyLoads(),
        system: 1,
        login: 1,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Token 审计' }));
    expect(await screen.findByTestId('api-token-log-tab')).not.toBeNull();
    expect(getLogManageLoads()).toEqual({
      ...createEmptyLoads(),
      system: 1,
      login: 1,
      apiToken: 1,
    });
  });

  it('renders an error fallback when a tab loader fails and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: LogManage } = await import('./index');
    const SystemStub = () => <div data-testid="system-recovered" />;
    const LoginStub = () => <div data-testid="login-recovered" />;
    const loginLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('login chunk failed'))
      .mockResolvedValueOnce({ default: LoginStub });

    const tabLoaders = {
      system: vi.fn().mockResolvedValue({ default: SystemStub }),
      pipeline: vi.fn().mockResolvedValue({ default: () => null }),
      login: loginLoader,
      apiToken: vi.fn().mockResolvedValue({ default: () => null }),
    };

    render(<LogManage tabLoaders={tabLoaders} />);
    expect(await screen.findByTestId('system-recovered')).not.toBeNull();
    expect(loginLoader).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '登录日志' }));
    expect(await screen.findByTestId('log-manage-tab-error')).not.toBeNull();
    expect(loginLoader).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('login-recovered')).not.toBeNull();
    expect(loginLoader).toHaveBeenCalledTimes(2);
  });
});
