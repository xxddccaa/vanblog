import request from '@/services/request';
import type { ApiResponse, RequestPayload } from '../types';

export async function createCustomPage(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/customPage', {
    method: 'POST',
    data: body,
  });
}

export async function createCustomFile(path: string, subPath: string): Promise<ApiResponse> {
  return request(`/api/admin/customPage/file?path=${path}&subPath=${subPath}`, {
    method: 'POST',
  });
}

export async function createCustomFolder(path: string, subPath: string): Promise<ApiResponse> {
  return request(`/api/admin/customPage/folder?path=${path}&subPath=${subPath}`, {
    method: 'POST',
  });
}

export async function updateCustomPage(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/customPage', {
    method: 'PUT',
    data: body,
  });
}

export async function updateCustomPageFileInFolder(
  pathname: string,
  filePath: string,
  content: string,
): Promise<ApiResponse> {
  return request('/api/admin/customPage/file', {
    method: 'PUT',
    data: {
      pathname,
      filePath,
      content,
    },
  });
}

export async function deleteCustomPageByPath(path: string): Promise<ApiResponse> {
  return request(`/api/admin/customPage?path=${path}`, {
    method: 'DELETE',
  });
}

export async function getCustomPages(): Promise<ApiResponse> {
  return request('/api/admin/customPage/all', {
    method: 'GET',
  });
}

export async function getCustomPageByPath(path: string): Promise<ApiResponse> {
  return request(`/api/admin/customPage?path=${path}`, {
    method: 'GET',
  });
}

export async function getCustomPageFolderTreeByPath(path: string): Promise<ApiResponse> {
  return request(`/api/admin/customPage/folder?path=${path}`, {
    method: 'GET',
  });
}

export async function getCustomPageFileDataByPath(
  path: string,
  key: string,
): Promise<ApiResponse> {
  return request(`/api/admin/customPage/file?path=${path}&key=${key}`, {
    method: 'GET',
  });
}
