import request from '@/services/request';
import type { ApiRequestOptions, ApiResponse, IdParam, RequestPayload } from '../types';

export async function login(
  body: RequestPayload,
  options?: ApiRequestOptions,
): Promise<ApiResponse> {
  return request('/api/admin/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}

export async function logout(options?: ApiRequestOptions): Promise<ApiResponse> {
  return request('/api/admin/auth/logout', {
    method: 'POST',
    ...(options || {}),
  });
}

export async function restore(
  data: RequestPayload,
  options?: ApiRequestOptions,
): Promise<ApiResponse> {
  return request('/api/admin/auth/restore', {
    method: 'POST',
    data,
    ...(options || {}),
  });
}

export async function updateUser(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/auth', {
    method: 'PUT',
    data: body,
  });
}

export async function createCollaborator(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/collaborator', {
    method: 'POST',
    data: body,
  });
}

export async function updateCollaborator(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/collaborator', {
    method: 'PUT',
    data: body,
  });
}

export async function deleteCollaborator(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/collaborator/${id}`, {
    method: 'DELETE',
  });
}

export async function getAllCollaborators(): Promise<ApiResponse> {
  return request('/api/admin/collaborator', {
    method: 'GET',
  });
}

export async function getAllCollaboratorsList(): Promise<ApiResponse> {
  return request('/api/admin/collaborator/list', {
    method: 'GET',
  });
}

export async function createApiToken(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/token', {
    method: 'POST',
    data,
  });
}

export async function deleteApiToken(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/token/${id}`, {
    method: 'DELETE',
  });
}

export async function getAllApiTokens(): Promise<ApiResponse> {
  return request('/api/admin/token', {
    method: 'GET',
  });
}
