import request from '@/services/request';
import type { ApiResponse, IdParam, QueryParams, RequestPayload } from '../types';

export async function getDocumentsByOption(params?: QueryParams): Promise<ApiResponse> {
  return request('/api/admin/document', {
    method: 'GET',
    params,
  });
}

export async function getDocumentTree(libraryId?: IdParam): Promise<ApiResponse> {
  return request('/api/admin/document/tree', {
    method: 'GET',
    params: libraryId ? { library_id: libraryId } : {},
  });
}

export async function getLibraries(): Promise<ApiResponse> {
  return request('/api/admin/document/libraries', {
    method: 'GET',
  });
}

export async function getDocumentsByLibrary(libraryId: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/document/library/${libraryId}`, {
    method: 'GET',
  });
}

export async function getDocumentById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}`, {
    method: 'GET',
  });
}

export async function createDocument(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/document', {
    method: 'POST',
    data,
  });
}

export async function updateDocument(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deleteDocument(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}`, {
    method: 'DELETE',
  });
}

export async function getDocumentRevisions(id: IdParam, limit = 30): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}/revisions?limit=${limit}`, {
    method: 'GET',
  });
}

export async function getDocumentRevisionById(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}/revisions/${revisionId}`, {
    method: 'GET',
  });
}

export async function restoreDocumentRevision(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}/revisions/${revisionId}/restore`, {
    method: 'POST',
  });
}

export async function moveDocument(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}/move`, {
    method: 'PUT',
    data,
  });
}

export async function exportLibraryDocuments(libraryId: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/document/library/${libraryId}/export`, {
    method: 'GET',
  });
}

export async function updateLibrary(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deleteLibrary(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}`, {
    method: 'DELETE',
  });
}

export async function getMindMaps(params?: QueryParams): Promise<ApiResponse> {
  return request('/api/admin/mindmap', {
    method: 'GET',
    params,
  });
}

export async function getMindMapById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'GET',
  });
}

export async function createMindMap(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/mindmap', {
    method: 'POST',
    data,
  });
}

export async function updateMindMap(id: IdParam, data: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deleteMindMap(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'DELETE',
  });
}

export async function searchMindMap(value: string): Promise<ApiResponse> {
  return request('/api/admin/mindmap/search', {
    method: 'GET',
    params: { value },
  });
}

export async function incrementMindMapView(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/mindmap/${id}/view`, {
    method: 'POST',
  });
}
