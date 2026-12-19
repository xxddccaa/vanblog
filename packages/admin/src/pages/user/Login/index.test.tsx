import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptPwd } from '@/services/van-blog/encryptPwd';

const apiMocks = {
  login: vi.fn(),
  getPublicSiteInfo: vi.fn(),
  fetchAllMeta: vi.fn(),
  getPrivateSiteAccess: vi.fn(),
};

const setInitialStateMock = vi.fn();
const historyPushMock = vi.fn();
const consumeReasonMock = vi.fn();
const storeAdminTokenMock = vi.fn();

vi.mock('@umijs/max', () => ({
  history: {
    push: (...args: unknown[]) => historyPushMock(...args),
    location: { query: {} },
  },
  useModel: () => ({
    setInitialState: setInitialStateMock,
  }),
}));

vi.mock('@/services/van-blog/api', () => ({
  login: (...args: unknown[]) => apiMocks.login(...args),
  getPublicSiteInfo: (...args: unknown[]) => apiMocks.getPublicSiteInfo(...args),
  fetchAllMeta: (...args: unknown[]) => apiMocks.fetchAllMeta(...args),
  getPrivateSiteAccess: (...args: unknown[]) => apiMocks.getPrivateSiteAccess(...args),
}));

vi.mock('@/components/AuthThemeSync', () => ({
  default: () => null,
}));

vi.mock('@/components/Footer', () => ({
  default: () => null,
}));

vi.mock('@/utils/adminBranding', () => ({
  applyAdminFavicon: vi.fn(),
  resolveAdminBrandLogo: () => '/admin/logo.svg',
}));

vi.mock('@/utils/adminSession', () => ({
  consumeAdminAuthExpiredReason: () => consumeReasonMock(),
  getSafeSiteReturnPath: () => '',
  getStoredAdminToken: () => '',
  storeAdminToken: (...args: unknown[]) => storeAdminTokenMock(...args),
  syncAdminAccessCookie: vi.fn(),
}));

let LoginPage: React.ComponentType;

beforeAll(async () => {
  LoginPage = (await import('./index')).default;
}, 60000);

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    consumeReasonMock.mockReturnValue('');
    apiMocks.getPublicSiteInfo.mockResolvedValue({ data: {} });
    apiMocks.fetchAllMeta.mockResolvedValue({ statusCode: 200, data: { version: '2.1.7' } });
    apiMocks.login.mockResolvedValue({
      statusCode: 200,
      data: {
        token: 'jwt-token-123',
        user: { id: 0, name: 'admin' },
      },
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...window.location,
        search: '',
        origin: 'https://www.dong-blog.fun',
        assign: vi.fn(),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('validates required username and password before calling login', async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole('button', { name: /登\s*录/ }));

    expect(await screen.findByText('用户名是必填项！')).toBeTruthy();
    expect(await screen.findByText('密码是必填项！')).toBeTruthy();
    expect(apiMocks.login).not.toHaveBeenCalled();
  });

  it('submits encrypted password, stores token, and displays auth expired reason when present', async () => {
    consumeReasonMock.mockReturnValue('登录状态已过期，请重新登录');
    render(<LoginPage />);

    expect(screen.getByText('登录状态已过期，请重新登录')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('用户名'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByPlaceholderText('密码'), { target: { value: 'pass1234' } });
    fireEvent.click(screen.getByRole('button', { name: /登\s*录/ }));

    await waitFor(() => {
      expect(apiMocks.login).toHaveBeenCalledWith({
        username: 'admin',
        password: encryptPwd('admin', 'pass1234'),
        type: 'account',
      });
    });
    await waitFor(() => {
      expect(storeAdminTokenMock).toHaveBeenCalledWith('jwt-token-123');
      expect(window.location.assign).toHaveBeenCalledWith('/admin/');
    });
  });
});
