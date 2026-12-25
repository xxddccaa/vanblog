import request from '@/services/request';
import type { ApiRequestOptions, ApiResponse, IdParam, LogFilters, RequestPayload } from '../types';

export async function fetchInitStatus(options?: ApiRequestOptions): Promise<ApiResponse> {
  return request('/api/admin/init/check', {
    method: 'GET',
    ...(options || {}),
  });
}

export async function fetchInit(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/init', {
    method: 'POST',
    data: body,
  });
}

export async function activeISR(): Promise<ApiResponse> {
  return request('/api/admin/isr', {
    method: 'POST',
  });
}

export async function getISRConfig(): Promise<ApiResponse> {
  return request('/api/admin/isr', {
    method: 'GET',
  });
}

export async function updateISRConfig(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/isr', {
    method: 'PUT',
    data: body,
  });
}

export async function getHttpsConfig(): Promise<ApiResponse> {
  return request('/api/admin/caddy/https', {
    method: 'GET',
  });
}

export async function setHttpsConfig(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/caddy/https', {
    method: 'PUT',
    data,
  });
}

export async function clearCaddyLog(): Promise<ApiResponse> {
  return request('/api/admin/caddy/log', {
    method: 'DELETE',
  });
}

export async function getCaddyConfig(): Promise<ApiResponse> {
  return request('/api/admin/caddy/config', {
    method: 'GET',
  });
}

export async function getCaddyLog(): Promise<ApiResponse> {
  return request('/api/admin/caddy/log', {
    method: 'GET',
  });
}

export async function getLog(
  type: string,
  page: number,
  pageSize = 10,
  filters: LogFilters = {},
): Promise<ApiResponse> {
  const query = new URLSearchParams({
    event: String(type),
    pageSize: String(pageSize),
    page: String(page),
  });
  if (filters && typeof filters === 'object') {
    const tokenName = typeof filters.tokenName === 'string' ? filters.tokenName.trim() : '';
    const method = typeof filters.method === 'string' ? filters.method.trim() : '';
    if (tokenName) {
      query.set('tokenName', tokenName);
    }
    if (method) {
      query.set('method', method);
    }
  }
  return request(`/api/admin/log?${query.toString()}`, {
    method: 'GET',
  });
}

export async function getSystemLogTail(cursor?: string, limit = 1000): Promise<ApiResponse> {
  const query = new URLSearchParams({
    event: 'system',
    tail: 'true',
    limit: String(limit),
  });
  if (cursor) {
    query.set('cursor', cursor);
  }
  return request(`/api/admin/log?${query.toString()}`, {
    method: 'GET',
  });
}

export async function getWelcomeData(
  tab: string,
  overviewNum = 5,
  viewNum = 5,
  articleTabNum = 5,
): Promise<ApiResponse> {
  return request(
    `/api/admin/analysis?tab=${tab}&viewerDataNum=${viewNum}&overviewDataNum=${overviewNum}&articleTabDataNum=${articleTabNum}`,
    {
      method: 'GET',
    },
  );
}

export async function getWelcomeInsights(
  days = 7,
  limit = 5,
  options: ApiRequestOptions = {},
): Promise<ApiResponse> {
  return request(`/api/admin/welcome/insights?days=${days}&limit=${limit}`, {
    method: 'GET',
    skipErrorHandler: true,
    ...(options || {}),
  });
}

export async function getPiplelines(): Promise<ApiResponse> {
  return request('/api/admin/pipeline', {
    method: 'GET',
  });
}

export async function getPipelineConfig(): Promise<ApiResponse> {
  return request('/api/admin/pipeline/config', {
    method: 'GET',
  });
}

export async function getPipelineById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'GET',
  });
}

export async function updatePipelineById(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deletePipelineById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'DELETE',
  });
}

export async function createPipeline(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/pipeline', {
    method: 'POST',
    data,
  });
}

export async function triggerPipelineById(id: IdParam, input?: unknown): Promise<ApiResponse> {
  return request(`/api/admin/pipeline/trigger/${id}`, {
    method: 'POST',
    data: input,
  });
}
