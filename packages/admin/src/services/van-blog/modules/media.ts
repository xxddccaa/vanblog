import request from '@/services/request';
import type { ApiResponse, RequestPayload } from '../types';

export async function scanImgsOfArticles(): Promise<ApiResponse> {
  return request('/api/admin/img/scan', {
    method: 'POST',
  });
}

export async function exportAllImgs(): Promise<ApiResponse> {
  return request('/api/admin/img/export', {
    method: 'POST',
  });
}

export async function downloadImgExport(fileName: string): Promise<Blob> {
  return request('/api/admin/img/export/download', {
    method: 'GET',
    params: { name: fileName },
    skipErrorHandler: true,
    responseType: 'blob',
  });
}

export async function getImgs(
  page: number,
  pageSize = 10,
  options?: { search?: string; storageType?: string },
): Promise<ApiResponse> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (options?.search && options.search.trim()) {
    params.set('search', options.search.trim());
  }
  if (options?.storageType === 'local' || options?.storageType === 'picgo') {
    params.set('storageType', options.storageType);
  }
  return request(`/api/admin/img?${params.toString()}`, {
    method: 'GET',
  });
}

export async function getOrphanImgs(): Promise<ApiResponse> {
  return request('/api/admin/img/orphans', {
    method: 'GET',
  });
}

export async function deleteOrphanImgs(signs: string[]): Promise<ApiResponse> {
  return request('/api/admin/img/orphans/delete', {
    method: 'POST',
    data: { signs },
  });
}

export async function deleteImgBySign(sign: string): Promise<ApiResponse> {
  return request(`/api/admin/img/${encodeURIComponent(sign)}`, {
    method: 'DELETE',
  });
}

export async function deleteAllIMG(): Promise<ApiResponse> {
  return request('/api/admin/img/all/delete', {
    method: 'DELETE',
  });
}

export async function getStaticSetting(): Promise<ApiResponse> {
  return request('/api/admin/setting/static', {
    method: 'GET',
  });
}

export async function updateStaticSetting(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/static', {
    method: 'PUT',
    data,
  });
}

export async function getAllIcons(page?: number, pageSize?: number): Promise<ApiResponse> {
  const params = page && pageSize ? `?page=${page}&pageSize=${pageSize}` : '';
  return request(`/api/admin/icon${params}`, {
    method: 'GET',
  });
}

export async function getIconByName(name: string): Promise<ApiResponse> {
  return request(`/api/admin/icon/${name}`, {
    method: 'GET',
  });
}

export async function createIcon(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/icon', {
    method: 'POST',
    data: body,
  });
}

export async function updateIcon(name: string, body: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/icon/${name}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteIcon(name: string): Promise<ApiResponse> {
  return request(`/api/admin/icon/${name}`, {
    method: 'DELETE',
  });
}

export async function deleteAllIcons(): Promise<ApiResponse> {
  return request('/api/admin/icon', {
    method: 'DELETE',
  });
}
