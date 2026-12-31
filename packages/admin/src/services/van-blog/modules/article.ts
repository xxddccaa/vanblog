import request from '@/services/request';
import type { ApiRequestOptions, ApiResponse, IdParam, QueryParams, RequestPayload } from '../types';

export async function createArticle(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/article', {
    method: 'POST',
    data: body,
  });
}

export async function updateArticle(id: IdParam, body: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteArticle(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}`, {
    method: 'DELETE',
  });
}

export async function getArticleById(
  id: IdParam,
  options: ApiRequestOptions = {},
): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}`, {
    method: 'GET',
    ...options,
  });
}

export async function getArticlesByOption(option: QueryParams): Promise<ApiResponse> {
  const searchParams = new URLSearchParams();
  for (const [k, v] of Object.entries(option)) {
    searchParams.set(k, String(v));
  }
  searchParams.set('toListView', 'true');
  return request(`/api/admin/article?${searchParams.toString()}`, {
    method: 'GET',
  });
}

export async function searchArtclesByLink(link: string): Promise<ApiResponse> {
  return request('/api/admin/article/searchByLink', {
    method: 'POST',
    data: {
      link,
    },
  });
}

export async function getArticleRevisions(id: IdParam, limit = 30): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}/revisions?limit=${limit}`, {
    method: 'GET',
  });
}

export async function getArticleRevisionById(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}/revisions/${revisionId}`, {
    method: 'GET',
  });
}

export async function restoreArticleRevision(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/article/${id}/revisions/${revisionId}/restore`, {
    method: 'POST',
  });
}

export async function batchUpdateArticles(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/article/batch-update', {
    method: 'POST',
    data: body,
  });
}

export async function aiWritingAssist(body: {
  action: 'summary' | 'title_slug' | 'tags' | 'rewrite' | 'proofread';
  title?: string;
  content?: string;
  selection?: string;
  existingTags?: string[];
  instruction?: string;
}): Promise<ApiResponse> {
  return request('/api/admin/ai-tagging/assist', {
    method: 'POST',
    data: body,
  });
}

export async function cleanupDuplicatePathnames(): Promise<ApiResponse> {
  return request('/api/admin/article/cleanup-duplicate-pathnames', {
    method: 'POST',
  });
}

export async function createDraft(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/draft', {
    method: 'POST',
    data: body,
  });
}

export async function updateDraft(id: IdParam, body: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteDraft(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}`, {
    method: 'DELETE',
  });
}

export async function getDraftById(id: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}`, {
    method: 'GET',
  });
}

export async function getDraftsByOption(option: QueryParams): Promise<ApiResponse> {
  const newQuery: QueryParams = {};
  for (const [k, v] of Object.entries(option)) {
    newQuery[k] = v;
  }
  let queryString = '';
  for (const [k, v] of Object.entries(newQuery)) {
    queryString += `${k}=${v}&`;
  }
  queryString = queryString.substring(0, queryString.length - 1);
  return request(`/api/admin/draft?${queryString}&toListView=true`, {
    method: 'GET',
  });
}

export async function publishDraft(id: IdParam, body?: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/draft/publish?id=${id}`, {
    method: 'POST',
    data: body,
  });
}

export async function scheduleDraft(id: IdParam, body?: RequestPayload): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}/schedule`, {
    method: 'POST',
    data: body,
  });
}

export async function getDraftRevisions(id: IdParam, limit = 30): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}/revisions?limit=${limit}`, {
    method: 'GET',
  });
}

export async function getDraftRevisionById(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}/revisions/${revisionId}`, {
    method: 'GET',
  });
}

export async function restoreDraftRevision(
  id: IdParam,
  revisionId: IdParam,
): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}/revisions/${revisionId}/restore`, {
    method: 'POST',
  });
}

export async function batchUpdateDrafts(body: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/draft/batch-update', {
    method: 'POST',
    data: body,
  });
}

export async function convertDocumentToDraft(
  id: IdParam,
  category?: string,
): Promise<ApiResponse> {
  return request(`/api/admin/document/${id}/convert-to-draft`, {
    method: 'POST',
    data: { category },
  });
}

export async function convertDraftToDocument(
  id: IdParam,
  libraryId?: IdParam,
  parentId?: IdParam | null,
): Promise<ApiResponse> {
  return request(`/api/admin/draft/${id}/convert-to-document`, {
    method: 'POST',
    data: { libraryId, parentId },
  });
}
