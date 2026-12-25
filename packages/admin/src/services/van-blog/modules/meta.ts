import request from '@/services/request';
import { encodeQuerystring } from '../encode';
import type { ApiRequestOptions, ApiResponse, RequestPayload } from '../types';

export async function fetchAllMeta(options?: ApiRequestOptions): Promise<ApiResponse> {
  return request('/api/admin/meta', {
    method: 'GET',
    ...(options || {}),
  });
}

export async function updateSiteInfo(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/site', {
    method: 'PUT',
    data: body,
  });
}

export async function getSiteInfo(): Promise<ApiResponse> {
  return request('/api/admin/meta/site', {
    method: 'GET',
  });
}

export async function getPublicSiteInfo(): Promise<ApiResponse> {
  return request('/api/public/site-info', {
    method: 'GET',
  });
}

export async function getPrivateSiteAccess(token: string): Promise<ApiResponse> {
  return request('/api/public/private-site/access', {
    method: 'GET',
    headers: { token },
    skipErrorHandler: true,
  });
}

export async function createDonate(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/reward', {
    method: 'POST',
    data: body,
  });
}

export async function updateDonate(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/reward', {
    method: 'PUT',
    data: body,
  });
}

export async function deleteDonate(name: string): Promise<ApiResponse> {
  return request(`/api/admin/meta/reward/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function getDonate(): Promise<ApiResponse> {
  return request('/api/admin/meta/reward', {
    method: 'GET',
  });
}

export async function createLink(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/link', {
    method: 'POST',
    data: body,
  });
}

export async function updateLink(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/link', {
    method: 'PUT',
    data: body,
  });
}

export async function deleteLink(name: string): Promise<ApiResponse> {
  return request(`/api/admin/meta/link/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function getLink(): Promise<ApiResponse> {
  return request('/api/admin/meta/link', {
    method: 'GET',
  });
}

export async function updateMenu(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/menu', {
    method: 'PUT',
    data: body,
  });
}

export async function getMenu(): Promise<ApiResponse> {
  return request('/api/admin/meta/menu', {
    method: 'GET',
  });
}

export async function resetMenuToDefault(): Promise<ApiResponse> {
  return request('/api/admin/meta/menu/reset', {
    method: 'POST',
  });
}

export async function updateSocial(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/social', {
    method: 'PUT',
    data: body,
  });
}

export async function getSocial(): Promise<ApiResponse> {
  return request('/api/admin/meta/social', {
    method: 'GET',
  });
}

export async function getSocialTypes(): Promise<ApiResponse> {
  return request('/api/admin/meta/social/types', {
    method: 'GET',
  });
}

export async function deleteSocial(name: string): Promise<ApiResponse> {
  return request(`/api/admin/meta/social/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function updateAbout(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/meta/about', {
    method: 'PUT',
    data: body,
  });
}

export async function getAbout(): Promise<ApiResponse> {
  return request('/api/admin/meta/about', {
    method: 'GET',
  });
}
