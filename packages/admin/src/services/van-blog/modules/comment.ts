import request from '@/services/request';
import type {
  ApiRequestOptions,
  ApiResponse,
  CommentBatchAction,
  IdParam,
  QueryParams,
  RequestPayload,
} from '../types';

const COMMENT_ADMIN_BASE = '/api/admin/comment';

const commentPath = (id: IdParam, suffix = '') =>
  `${COMMENT_ADMIN_BASE}/${encodeURIComponent(String(id))}${suffix}`;

export async function getComments(
  params?: QueryParams,
  options?: ApiRequestOptions,
): Promise<ApiResponse> {
  return request(COMMENT_ADMIN_BASE, {
    method: 'GET',
    params,
    ...(options || {}),
  });
}

export async function getCommentStats(options?: ApiRequestOptions): Promise<ApiResponse> {
  return request(`${COMMENT_ADMIN_BASE}/stats`, {
    method: 'GET',
    ...(options || {}),
  });
}

export async function updateComment(id: IdParam, body: RequestPayload): Promise<ApiResponse> {
  return request(commentPath(id), {
    method: 'PATCH',
    data: body,
  });
}

export async function batchUpdateComments(
  ids: IdParam[],
  action: CommentBatchAction,
): Promise<ApiResponse> {
  return request(`${COMMENT_ADMIN_BASE}/batch`, {
    method: 'POST',
    data: { ids, action },
  });
}

export async function deleteComment(id: IdParam): Promise<ApiResponse> {
  return request(commentPath(id), {
    method: 'DELETE',
  });
}

export async function purgeComment(id: IdParam): Promise<ApiResponse> {
  return request(commentPath(id, '/purge'), {
    method: 'DELETE',
  });
}

export async function replyComment(id: IdParam, content: string): Promise<ApiResponse> {
  return request(commentPath(id, '/reply'), {
    method: 'POST',
    data: { content },
  });
}

export async function getCommentSetting(): Promise<ApiResponse> {
  return request(`${COMMENT_ADMIN_BASE}/setting`, {
    method: 'GET',
  });
}

export async function updateCommentSetting(body: RequestPayload): Promise<ApiResponse> {
  return request(`${COMMENT_ADMIN_BASE}/setting`, {
    method: 'PUT',
    data: body,
  });
}

export async function sendCommentTestMail(to: string): Promise<ApiResponse> {
  return request(`${COMMENT_ADMIN_BASE}/notify/test`, {
    method: 'POST',
    data: { to },
  });
}
