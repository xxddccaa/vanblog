import request from '@/services/request';
import type { ApiResponse, RequestPayload } from '../types';

export async function getLoginConfig(): Promise<ApiResponse> {
  return request('/api/admin/setting/login', {
    method: 'GET',
  });
}

export async function updateLoginConfig(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/login', {
    method: 'PUT',
    data: body,
  });
}

export async function getAdminThemeConfig(): Promise<ApiResponse> {
  return request('/api/admin/setting/adminTheme', {
    method: 'GET',
  });
}

export async function updateAdminThemeConfig(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/adminTheme', {
    method: 'PUT',
    data: body,
  });
}

export async function resetAdminThemeToDefault(): Promise<ApiResponse> {
  return request('/api/admin/setting/adminTheme/reset', {
    method: 'POST',
  });
}

export async function getAdminLayoutConfig(): Promise<ApiResponse> {
  return request('/api/admin/setting/adminLayout', {
    method: 'GET',
  });
}

export async function updateAdminLayoutConfig(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/adminLayout', {
    method: 'PUT',
    data: body,
  });
}

export async function resetAdminLayoutToDefault(): Promise<ApiResponse> {
  return request('/api/admin/setting/adminLayout/reset', {
    method: 'POST',
  });
}

export async function getLayoutConfig(): Promise<ApiResponse> {
  return request('/api/admin/setting/layout', {
    method: 'GET',
  });
}

export async function updateLayoutConfig(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/layout', {
    method: 'PUT',
    data: body,
  });
}

export async function getFontSetting(): Promise<ApiResponse> {
  return request('/api/admin/setting/font', {
    method: 'GET',
  });
}

export async function updateFontSetting(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/font', {
    method: 'PUT',
    data: body,
  });
}

export async function getPublicMaskSetting(): Promise<ApiResponse> {
  return request('/api/admin/setting/public-mask', {
    method: 'GET',
  });
}

export async function updatePublicMaskSetting(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/public-mask', {
    method: 'PUT',
    data,
  });
}

export async function previewPublicMask(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/public-mask/preview', {
    method: 'POST',
    data,
  });
}

export async function scanPublicMask(data?: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/public-mask/scan', {
    method: 'POST',
    data,
  });
}
