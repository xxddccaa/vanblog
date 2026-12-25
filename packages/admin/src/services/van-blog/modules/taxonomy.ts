import request from '@/services/request';
import { encodeQuerystring } from '../encode';
import type { ApiResponse, IdParam, QueryParams, RequestPayload } from '../types';

export async function getAllCategories(withAllData = false): Promise<ApiResponse> {
  return request(`/api/admin/category/all?detail=${withAllData ? 'true' : 'false'}`, {
    method: 'GET',
  });
}

export async function createCategory(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/category/', {
    method: 'POST',
    data: body,
  });
}

export async function updateCategory(name: string, value: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/category/${encodeQuerystring(name)}`, {
    method: 'PUT',
    data: value,
  });
}

export async function deleteCategory(name: string): Promise<ApiResponse> {
  return request(`/api/admin/category/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function updateCategoriesSort(categories: unknown): Promise<ApiResponse> {
  return request('/api/admin/category/', {
    method: 'PUT',
    data: { categories },
  });
}

export async function initializeCategoriesSort(): Promise<ApiResponse> {
  return request('/api/admin/category/init-sort', {
    method: 'POST',
  });
}

export async function getTags(): Promise<ApiResponse> {
  return request('/api/admin/tag/all', {
    method: 'GET',
  });
}

export async function updateTag(name: string, value: string): Promise<ApiResponse> {
  return request(`/api/admin/tag/${encodeQuerystring(name)}?value=${value}`, {
    method: 'PUT',
  });
}

export async function deleteTag(name: string): Promise<ApiResponse> {
  return request(`/api/admin/tag/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function getMoments(option: QueryParams): Promise<ApiResponse> {
  let queryString = '';
  for (const [k, v] of Object.entries(option)) {
    if (v !== undefined) {
      queryString += `${k}=${v}&`;
    }
  }
  queryString = queryString.substring(0, queryString.length - 1);
  queryString = encodeQuerystring(queryString);

  return request(`/api/admin/moment?${queryString}`, {
    method: 'GET',
  });
}

export async function createMoment(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/moment', {
    method: 'POST',
    data: body,
  });
}

export async function updateMoment(id: IdParam, body: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/moment/${id}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteMoment(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/moment/${id}`, {
    method: 'DELETE',
  });
}

export async function getMomentById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/moment/${id}`, {
    method: 'GET',
  });
}

export async function getAdminSeries(params?: QueryParams): Promise<ApiResponse> {
  return request('/api/admin/series', {
    method: 'GET',
    params,
  });
}

export async function getAdminSeriesById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/series/${id}`, {
    method: 'GET',
  });
}

export async function createAdminSeries(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/series', {
    method: 'POST',
    data,
  });
}

export async function updateAdminSeries(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/series/${id}`, {
    method: 'PATCH',
    data,
  });
}

export async function deleteAdminSeries(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/series/${id}`, {
    method: 'DELETE',
  });
}

export async function setAdminSeriesItems(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/series/${id}/items`, {
    method: 'PUT',
    data,
  });
}
