import fs from 'node:fs/promises';
import path from 'node:path';

const MIME_TYPES_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

export class VanBlogApiError extends Error {
  constructor(message, { status = 500, statusCode = status, details = null } = {}) {
    super(message);
    this.name = 'VanBlogApiError';
    this.status = status;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const buildQuery = (params = {}) => {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    qs.set(key, String(value));
  }
  const serialized = qs.toString();
  return serialized ? `?${serialized}` : '';
};

const normalizeBaseUrl = (rawUrl) => {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('VANBLOG_URL is required');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported VanBlog URL protocol: ${parsed.protocol}`);
  }
  return trimmed.replace(/\/+$/, '');
};

export class VanBlogClient {
  constructor({ baseUrl, token, fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = String(token || '').trim();
    if (!this.token) {
      throw new Error('VANBLOG_TOKEN is required');
    }
    if (typeof fetchImpl !== 'function') {
      throw new Error('Fetch implementation is required');
    }
    this.fetch = fetchImpl;
  }

  async request(method, apiPath, { query, body, formData } = {}) {
    const url = `${this.baseUrl}${apiPath}${buildQuery(query)}`;
    const headers = {
      token: this.token,
    };

    const init = {
      method,
      headers,
    };

    if (formData) {
      init.body = formData;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const response = await this.fetch(url, init);
    const rawText = await response.text();
    let parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const serverMessage = parsed?.message || rawText || response.statusText || 'Request failed';
      const hint =
        response.status === 403
          ? ' (insufficient API token scope for this action)'
          : response.status === 401
            ? ' (invalid, expired, or revoked token)'
            : '';
      throw new VanBlogApiError(`HTTP ${response.status}: ${serverMessage}${hint}`, {
        status: response.status,
        statusCode: parsed?.statusCode ?? response.status,
        details: parsed,
      });
    }

    if (parsed && typeof parsed === 'object' && typeof parsed.statusCode === 'number') {
      if (parsed.statusCode !== 200) {
        throw new VanBlogApiError(parsed.message || `API returned statusCode ${parsed.statusCode}`, {
          status: response.status,
          statusCode: parsed.statusCode,
          details: parsed,
        });
      }
      return parsed.data;
    }

    return parsed ?? rawText;
  }

  verifyToken() {
    return this.request('GET', '/api/admin/token/verify');
  }

  listArticles(params = {}) {
    return this.request('GET', '/api/admin/article', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
        category: params.category,
        tags: Array.isArray(params.tags) ? params.tags.join(',') : params.tags,
        title: params.title,
        toListView: params.toListView ?? true,
        sortCreatedAt: params.sortCreatedAt,
        sortTop: params.sortTop,
      },
    });
  }

  getArticle(idOrPathname) {
    return this.request('GET', `/api/admin/article/${encodeURIComponent(String(idOrPathname))}`);
  }

  createArticle(payload) {
    return this.request('POST', '/api/admin/article', { body: payload });
  }

  updateArticle(id, payload) {
    return this.request('PUT', `/api/admin/article/${encodeURIComponent(String(id))}`, {
      body: payload,
    });
  }

  deleteArticle(id) {
    return this.request('DELETE', `/api/admin/article/${encodeURIComponent(String(id))}`);
  }

  listArticleRevisions(id, limit = 30) {
    return this.request('GET', `/api/admin/article/${encodeURIComponent(String(id))}/revisions`, {
      query: { limit },
    });
  }

  getArticleRevision(id, revisionId) {
    return this.request(
      'GET',
      `/api/admin/article/${encodeURIComponent(String(id))}/revisions/${encodeURIComponent(String(revisionId))}`,
    );
  }

  restoreArticleRevision(id, revisionId) {
    return this.request(
      'POST',
      `/api/admin/article/${encodeURIComponent(String(id))}/revisions/${encodeURIComponent(String(revisionId))}/restore`,
    );
  }

  listDrafts(params = {}) {
    return this.request('GET', '/api/admin/draft', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
        category: params.category,
        tags: Array.isArray(params.tags) ? params.tags.join(',') : params.tags,
        title: params.title,
        toListView: params.toListView ?? true,
      },
    });
  }

  getDraft(id) {
    return this.request('GET', `/api/admin/draft/${encodeURIComponent(String(id))}`);
  }

  createDraft(payload) {
    return this.request('POST', '/api/admin/draft', { body: payload });
  }

  updateDraft(id, payload) {
    return this.request('PUT', `/api/admin/draft/${encodeURIComponent(String(id))}`, {
      body: payload,
    });
  }

  publishDraft(id, payload = {}) {
    return this.request('POST', '/api/admin/draft/publish', {
      query: { id },
      body: payload,
    });
  }

  scheduleDraft(id, payload = {}) {
    return this.request(
      'POST',
      `/api/admin/draft/${encodeURIComponent(String(id))}/schedule`,
      {
        body: payload,
      },
    );
  }

  listMoments(params = {}) {
    return this.request('GET', '/api/admin/moment', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      },
    });
  }

  createMoment(payload) {
    return this.request('POST', '/api/admin/moment', { body: payload });
  }

  async uploadImage({ filePath, withWaterMark = false, waterMarkText, skipCompress = false } = {}) {
    const resolvedPath = String(filePath || '').trim();
    if (!resolvedPath) {
      throw new Error('filePath is required');
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeType = MIME_TYPES_BY_EXT[ext];
    if (!mimeType) {
      throw new Error(
        `Unsupported image extension "${ext || '(none)'}"; allowed: ${Object.keys(MIME_TYPES_BY_EXT).join(', ')}`,
      );
    }

    const bytes = await fs.readFile(resolvedPath);
    if (!bytes.length) {
      throw new Error('Cannot upload an empty file');
    }

    const formData = new FormData();
    formData.append('file', new Blob([bytes], { type: mimeType }), path.basename(resolvedPath));

    return this.request('POST', '/api/admin/img/upload', {
      query: {
        withWaterMark: Boolean(withWaterMark),
        waterMarkText,
        skipCompress: Boolean(skipCompress),
      },
      formData,
    });
  }

  async listCategoriesAndTags() {
    const [categories, tags] = await Promise.all([
      this.request('GET', '/api/admin/category/all'),
      this.request('GET', '/api/admin/tag/all'),
    ]);
    return { categories, tags };
  }

  listComments(params = {}) {
    return this.request('GET', '/api/admin/comment', {
      query: {
        status: params.status,
        search: params.search,
        target: params.target,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      },
    });
  }

  moderateComment(params = {}) {
    const hasIds = Array.isArray(params.ids) && params.ids.length > 0;
    const hasId = params.id !== undefined && params.id !== null && params.id !== '';

    if (hasId && hasIds) {
      throw new Error('Provide either id or ids, not both');
    }

    if (hasIds) {
      if (!params.action) {
        throw new Error('action is required when moderating comments in batch');
      }
      return this.request('POST', '/api/admin/comment/batch', {
        body: {
          action: params.action,
          ids: params.ids,
        },
      });
    }

    if (!hasId) {
      throw new Error('Either id or ids is required');
    }

    const encodedId = encodeURIComponent(String(params.id));
    if (params.action === 'delete') {
      return this.request('DELETE', `/api/admin/comment/${encodedId}`);
    }
    if (params.action === 'purge') {
      return this.request('DELETE', `/api/admin/comment/${encodedId}/purge`);
    }

    const body = {};
    if (params.action !== undefined) {
      const actionStatusMap = {
        approve: 'approved',
        spam: 'spam',
        pending: 'pending',
      };
      const mappedStatus = actionStatusMap[params.action];
      if (!mappedStatus) {
        throw new Error(`Unsupported comment action: ${String(params.action)}`);
      }
      if (params.status !== undefined && params.status !== mappedStatus) {
        throw new Error(`Conflicting status "${params.status}" for action "${params.action}"`);
      }
      body.status = mappedStatus;
    }
    if (params.status !== undefined) body.status = params.status;
    if (params.pinned !== undefined) body.pinned = params.pinned;
    if (params.content !== undefined) body.content = params.content;

    if (Object.keys(body).length === 0) {
      throw new Error('At least one of action, status, pinned, or content is required');
    }

    return this.request('PATCH', `/api/admin/comment/${encodedId}`, {
      body,
    });
  }

  replyComment(id, content) {
    if (id === undefined || id === null || id === '') {
      throw new Error('Comment id is required');
    }
    const text = String(content || '').trim();
    if (!text) {
      throw new Error('Reply content is required');
    }
    return this.request('POST', `/api/admin/comment/${encodeURIComponent(String(id))}/reply`, {
      body: { content: text },
    });
  }
}
