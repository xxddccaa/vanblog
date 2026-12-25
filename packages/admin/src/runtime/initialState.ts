import {
  fetchAllMeta,
  getAdminLayoutConfig,
  getAdminThemeConfig,
  type ApiRequestOptions,
} from '@/services/van-blog/api';
import {
  ADMIN_INIT_PATH,
  ADMIN_LOGIN_PATH,
  ADMIN_RESTORE_PATH,
  handleAdminAuthExpired,
  hasStoredAdminToken,
  isAuthExpiredResponse,
} from '@/utils/adminSession';
import { readStoredAdminThemeConfig, storeAdminThemeConfig } from '@/utils/adminTheme';
import { history } from '@umijs/max';

export function shouldSkipInitialAuthHandlers(
  pathname: string,
  hasToken: boolean,
  loginPath = ADMIN_LOGIN_PATH,
): boolean {
  return pathname == loginPath || pathname == ADMIN_INIT_PATH || !hasToken;
}

export function shouldRequestAdminThemeConfig(
  pathname: string,
  hasToken: boolean,
  loginPath = ADMIN_LOGIN_PATH,
): boolean {
  return Boolean(hasToken && ![loginPath, ADMIN_INIT_PATH, ADMIN_RESTORE_PATH].includes(pathname));
}

export async function fetchAdminInitData(
  option?: ApiRequestOptions,
  loginPath = ADMIN_LOGIN_PATH,
): Promise<Record<string, any>> {
  try {
    const msg = await fetchAllMeta(option);
    if (isAuthExpiredResponse(msg)) {
      if (!option?.skipAuthExpiredHandler && hasStoredAdminToken()) {
        handleAdminAuthExpired();
      }
      return {};
    }
    if (msg.statusCode == 233) {
      history.push(ADMIN_INIT_PATH);
      return msg.data || {};
    } else if (history.location.pathname == ADMIN_INIT_PATH && msg.statusCode == 200) {
      history.push('/');
    }
    if (msg?.statusCode !== 200) {
      return {};
    }
    return msg.data || {};
  } catch {
    history.push(loginPath);
    return {};
  }
}

export async function fetchAdminLayoutData(): Promise<any> {
  try {
    const { data } = await getAdminLayoutConfig();
    return data;
  } catch {
    return null;
  }
}

export async function fetchAdminThemeData(shouldRequestAdminTheme: boolean): Promise<any> {
  const fallbackThemeConfig = readStoredAdminThemeConfig();

  if (!shouldRequestAdminTheme) {
    return fallbackThemeConfig;
  }

  try {
    const res = await getAdminThemeConfig();
    if (res?.statusCode === 200 && res?.data) {
      return storeAdminThemeConfig(res.data);
    }
    return fallbackThemeConfig;
  } catch {
    return fallbackThemeConfig;
  }
}
