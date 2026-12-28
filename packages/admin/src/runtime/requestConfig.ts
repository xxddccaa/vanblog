import type { RequestOptions } from '@/services/request';

export interface AdminErrorResponse {
  statusCode?: number;
  message?: string;
  [key: string]: any;
}

export interface AdaptedAdminResponse extends AdminErrorResponse {
  success: boolean;
  errorMessage?: string;
}

export function adaptAdminErrorResponse(resData: AdminErrorResponse): AdaptedAdminResponse {
  let errorMessage = resData.message;
  const success = resData?.statusCode == 200 || resData?.statusCode == 233;
  if (resData?.statusCode == 401 && resData?.message == 'Unauthorized') {
    errorMessage = '登录失效';
  }
  if (errorMessage == 'Forbidden resource') {
    errorMessage = '权限不足！';
  }
  return {
    ...resData,
    success,
    errorMessage,
  };
}

export function injectAdminTokenInterceptor(url: string, options: RequestOptions = {}) {
  return {
    url,
    options: {
      ...options,
      interceptors: true,
      headers: {
        ...options.headers,
        token: (() => {
          return window.localStorage.getItem('token') || 'null';
        })(),
      },
    },
  };
}

export const adminRequestConfig = {
  errorConfig: {
    adaptor: adaptAdminErrorResponse,
  },
  requestInterceptors: [injectAdminTokenInterceptor],
};
