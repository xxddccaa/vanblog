import request from '@/services/request';
import type { ApiResponse, QueryParams, RequestPayload } from '../types';

export async function getSearchSetting(): Promise<ApiResponse> {
  return request('/api/admin/setting/search', {
    method: 'GET',
  });
}

export async function updateSearchSetting(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/setting/search', {
    method: 'PUT',
    data: body,
  });
}

export async function testSearchEmbedding(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/search/test', {
    method: 'POST',
    data: body,
  });
}

export async function getSearchStatus(): Promise<ApiResponse> {
  return request('/api/admin/search/status', {
    method: 'GET',
  });
}

export async function getSearchReindexStatus(): Promise<ApiResponse> {
  return request('/api/admin/search/reindex', {
    method: 'GET',
  });
}

export async function triggerSearchReindex(body?: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/search/reindex', {
    method: 'POST',
    data: body,
  });
}

export async function searchAllContent(params?: QueryParams): Promise<ApiResponse> {
  return request('/api/admin/search/all', {
    method: 'GET',
    params,
  });
}
