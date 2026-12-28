import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const MIME_TYPES_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const parsePositiveTimeoutMs = (value) => {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
};

const parseUploadRoots = (raw) => {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(path.delimiter)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
};

const isPathWithinRoot = (realRoot, realTarget) => {
  const rel = path.relative(realRoot, realTarget);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

const requirePathSegment = (value, field) => {
  const str = String(value ?? '').trim();
  if (!str || str === '.' || str === '..' || str.includes('/') || str.includes('\\')) {
    throw new Error(`${field} must be a valid single path segment`);
  }
  return encodeURIComponent(str);
};

const requirePositiveIntId = (value, field = 'id') => {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`${field} must be a positive integer`);
  }
  return num;
};

const normalizeCommentTarget = (params = {}) => {
  const hasId = params.id !== undefined && params.id !== null && params.id !== '';
  const hasIdsField = params.ids !== undefined && params.ids !== null;

  if (hasId && hasIdsField) {
    throw new Error('Provide either id or ids, not both');
  }

  if (hasIdsField) {
    if (!Array.isArray(params.ids) || params.ids.length === 0) {
      throw new Error('ids must be a non-empty array');
    }
    return {
      kind: 'batch',
      ids: params.ids.map((item, idx) => requirePositiveIntId(item, `ids[${idx}]`)),
    };
  }

  if (!hasId) {
    throw new Error('Either id or non-empty ids array is required');
  }

  return {
    kind: 'single',
    encodedId: String(requirePositiveIntId(params.id, 'id')),
  };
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
  constructor({
    baseUrl,
    token,
    fetchImpl = globalThis.fetch,
    timeoutMs,
    uploadRoot,
    maxUploadBytes,
  } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = String(token || '').trim();
    if (!this.token) {
      throw new Error('VANBLOG_TOKEN is required');
    }
    if (typeof fetchImpl !== 'function') {
      throw new Error('Fetch implementation is required');
    }
    this.fetch = fetchImpl;
    this.timeoutMs =
      parsePositiveTimeoutMs(timeoutMs) ??
      parsePositiveTimeoutMs(process.env.VANBLOG_TIMEOUT_MS) ??
      DEFAULT_REQUEST_TIMEOUT_MS;
    this._explicitUploadRoot = uploadRoot;
    if (maxUploadBytes !== undefined && maxUploadBytes !== null && maxUploadBytes !== '') {
      const parsedLimit = parsePositiveTimeoutMs(maxUploadBytes);
      if (parsedLimit === null) {
        throw new Error('maxUploadBytes must be a positive integer');
      }
      this._explicitMaxUploadBytes = parsedLimit;
    } else {
      this._explicitMaxUploadBytes = null;
    }
  }

  getMaxUploadBytes() {
    if (this._explicitMaxUploadBytes !== null) {
      return this._explicitMaxUploadBytes;
    }
    const rawEnvLimit = process.env.VANBLOG_MCP_MAX_UPLOAD_BYTES;
    if (rawEnvLimit !== undefined && String(rawEnvLimit).trim() !== '') {
      const parsed = parsePositiveTimeoutMs(rawEnvLimit);
      if (parsed === null) {
        throw new Error('MAX_UPLOAD_BYTES must be a positive integer');
      }
      return parsed;
    }
    return MAX_UPLOAD_BYTES;
  }

  async resolveAllowedUploadRoots() {
    const rawSource =
      this._explicitUploadRoot !== undefined
        ? this._explicitUploadRoot
        : process.env.VANBLOG_MCP_UPLOAD_ROOT;
    const configuredRoots = parseUploadRoots(rawSource);
    if (configuredRoots.length === 0) {
      return null;
    }
    const resolved = [];
    for (const root of configuredRoots) {
      const resolvedRoot = path.resolve(root);
      const realRoot = await fs.realpath(resolvedRoot);
      const stat = await fs.stat(realRoot);
      if (!stat.isDirectory()) {
        throw new Error(`Configured VANBLOG_MCP_UPLOAD_ROOT "${root}" is not a directory`);
      }
      resolved.push({ resolvedRoot, realRoot });
    }
    return resolved;
  }

  async request(method, apiPath, { query, body, formData, timeoutMs } = {}) {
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

    const effectiveTimeoutMs = parsePositiveTimeoutMs(timeoutMs) ?? this.timeoutMs;
    if (typeof AbortSignal?.timeout === 'function') {
      init.signal = AbortSignal.timeout(effectiveTimeoutMs);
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
      if (parsed.data !== undefined) {
        return parsed.data;
      }
      return {
        ok: true,
        ...(parsed.message ? { message: parsed.message } : {}),
      };
    }

    return parsed ?? rawText;
  }

  verifyToken(options = {}) {
    return this.request('GET', '/api/admin/token/verify', options);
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
    return this.request('GET', `/api/admin/article/${requirePathSegment(idOrPathname, 'idOrPathname')}`);
  }

  createArticle(payload) {
    return this.request('POST', '/api/admin/article', { body: payload });
  }

  updateArticle(id, payload) {
    return this.request('PUT', `/api/admin/article/${requirePositiveIntId(id, 'id')}`, {
      body: payload,
    });
  }

  deleteArticle(id) {
    return this.request('DELETE', `/api/admin/article/${requirePositiveIntId(id, 'id')}`);
  }

  listArticleRevisions(id, limit = 30) {
    return this.request('GET', `/api/admin/article/${requirePositiveIntId(id, 'id')}/revisions`, {
      query: { limit },
    });
  }

  getArticleRevision(id, revisionId) {
    return this.request(
      'GET',
      `/api/admin/article/${requirePositiveIntId(id, 'id')}/revisions/${requirePositiveIntId(revisionId, 'revisionId')}`,
    );
  }

  restoreArticleRevision(id, revisionId) {
    return this.request(
      'POST',
      `/api/admin/article/${requirePositiveIntId(id, 'id')}/revisions/${requirePositiveIntId(revisionId, 'revisionId')}/restore`,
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
    return this.request('GET', `/api/admin/draft/${requirePositiveIntId(id, 'id')}`);
  }

  createDraft(payload) {
    return this.request('POST', '/api/admin/draft', { body: payload });
  }

  updateDraft(id, payload) {
    return this.request('PUT', `/api/admin/draft/${requirePositiveIntId(id, 'id')}`, {
      body: payload,
    });
  }

  publishDraft(id, payload = {}) {
    return this.request('POST', '/api/admin/draft/publish', {
      query: { id: requirePositiveIntId(id, 'id') },
      body: payload,
    });
  }

  scheduleDraft(id, payload = {}) {
    return this.request(
      'POST',
      `/api/admin/draft/${requirePositiveIntId(id, 'id')}/schedule`,
      {
        body: payload,
      },
    );
  }

  deleteDraft(id) {
    return this.request('DELETE', `/api/admin/draft/${requirePositiveIntId(id, 'id')}`);
  }

  convertDraftToDocument(id, payload = {}) {
    return this.request(
      'POST',
      `/api/admin/draft/${requirePositiveIntId(id, 'id')}/convert-to-document`,
      { body: payload },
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

  updateMoment(id, payload) {
    return this.request('PUT', `/api/admin/moment/${requirePositiveIntId(id, 'id')}`, {
      body: payload,
    });
  }

  deleteMoment(id) {
    return this.request('DELETE', `/api/admin/moment/${requirePositiveIntId(id, 'id')}`);
  }

  listDocuments(params = {}) {
    return this.request('GET', '/api/admin/document', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
        title: params.title,
        library_id: params.library_id,
        parent_id: params.parent_id,
        type: params.type,
        author: params.author,
        toListView: params.toListView ?? true,
        sortCreatedAt: params.sortCreatedAt,
      },
    });
  }

  listDocumentLibraries() {
    return this.request('GET', '/api/admin/document/libraries');
  }

  getDocumentTree(libraryId) {
    return this.request('GET', '/api/admin/document/tree', {
      query: libraryId !== undefined ? { library_id: libraryId } : undefined,
    });
  }

  searchDocuments(query) {
    return this.request('GET', '/api/admin/document/search', {
      query: { value: query },
    });
  }

  hybridSearchBlog(params = {}) {
    const query = params.query ?? params.value;
    return this.request('GET', '/api/admin/search/all', {
      query: {
        value: query,
        limit: params.limit ?? 20,
        mode: params.mode,
        type: params.type,
      },
    });
  }

  getDocument(id) {
    return this.request('GET', `/api/admin/document/${requirePositiveIntId(id, 'id')}`);
  }

  createDocument(payload) {
    return this.request('POST', '/api/admin/document', { body: payload });
  }

  updateDocument(id, payload) {
    return this.request('PUT', `/api/admin/document/${requirePositiveIntId(id, 'id')}`, {
      body: payload,
    });
  }

  moveDocument(id, payload) {
    return this.request('PUT', `/api/admin/document/${requirePositiveIntId(id, 'id')}/move`, {
      body: payload,
    });
  }

  deleteDocument(id) {
    return this.request('DELETE', `/api/admin/document/${requirePositiveIntId(id, 'id')}`);
  }

  convertDocumentToDraft(id, category) {
    return this.request(
      'POST',
      `/api/admin/document/${requirePositiveIntId(id, 'id')}/convert-to-draft`,
      { body: { category } },
    );
  }

  listImages(params = {}) {
    if (params.all === true) {
      return this.request('GET', '/api/admin/img/all');
    }
    return this.request('GET', '/api/admin/img', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      },
    });
  }

  async uploadImage({ filePath, withWaterMark = false, waterMarkText, skipCompress = false } = {}) {
    const inputPath = String(filePath || '').trim();
    if (!inputPath) {
      throw new Error('filePath is required');
    }
    const resolvedInput = path.resolve(inputPath);
    const allowedRoots = await this.resolveAllowedUploadRoots();
    const inputExt = path.extname(resolvedInput).toLowerCase();

    // When no upload root allowlist is configured, fail fast on unsupported extensions before fs calls.
    if (!allowedRoots && !MIME_TYPES_BY_EXT[inputExt]) {
      throw new Error(
        `Unsupported image extension "${inputExt || '(none)'}"; allowed: ${Object.keys(MIME_TYPES_BY_EXT).join(', ')}`,
      );
    }

    let realFilePath;
    try {
      realFilePath = await fs.realpath(resolvedInput);
    } catch (error) {
      // Avoid leaking file existence outside configured upload roots on ENOENT/EACCES.
      if (
        allowedRoots &&
        !allowedRoots.some(
          ({ resolvedRoot, realRoot }) =>
            isPathWithinRoot(resolvedRoot, resolvedInput) ||
            isPathWithinRoot(realRoot, resolvedInput),
        )
      ) {
        throw new Error('Upload path is outside allowed VANBLOG_MCP_UPLOAD_ROOT');
      }
      throw error;
    }

    if (allowedRoots) {
      const withinAllowedRoot = allowedRoots.some(({ realRoot }) =>
        isPathWithinRoot(realRoot, realFilePath),
      );
      if (!withinAllowedRoot) {
        throw new Error('Upload path is outside allowed VANBLOG_MCP_UPLOAD_ROOT');
      }
    }

    const realExt = path.extname(realFilePath).toLowerCase();
    const mimeType = MIME_TYPES_BY_EXT[realExt];
    if (!MIME_TYPES_BY_EXT[inputExt] || !mimeType) {
      const rejectedExt = !MIME_TYPES_BY_EXT[inputExt] ? inputExt : realExt;
      throw new Error(
        `Unsupported image extension "${rejectedExt || '(none)'}"; allowed: ${Object.keys(MIME_TYPES_BY_EXT).join(', ')}`,
      );
    }

    const maxBytes = this.getMaxUploadBytes();
    const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
    // Open once with O_NOFOLLOW and stat the descriptor to prevent OOM and symlink-swap TOCTOU.
    const handle = await fs.open(realFilePath, openFlags);
    let bytes;
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new Error('filePath must point to a regular file');
      }
      if (stat.size === 0) {
        throw new Error('Cannot upload an empty file');
      }
      if (stat.size > maxBytes) {
        throw new Error(
          `File size (${stat.size} bytes) exceeds MAX_UPLOAD_BYTES limit (${maxBytes} bytes)`,
        );
      }
      bytes = await handle.readFile();
    } finally {
      await handle.close();
    }

    if (!bytes.length) {
      throw new Error('Cannot upload an empty file');
    }
    if (bytes.length > maxBytes) {
      throw new Error(
        `File size (${bytes.length} bytes) exceeds MAX_UPLOAD_BYTES limit (${maxBytes} bytes)`,
      );
    }

    const formData = new FormData();
    formData.append('file', new Blob([bytes], { type: mimeType }), path.basename(resolvedInput));

    return this.request('POST', '/api/admin/img/upload', {
      query: {
        withWaterMark: Boolean(withWaterMark),
        waterMarkText,
        skipCompress: Boolean(skipCompress),
      },
      formData,
    });
  }

  deleteImage(sign) {
    return this.request('DELETE', `/api/admin/img/${requirePathSegment(sign, 'sign')}`);
  }

  scanArticleImages() {
    return this.request('POST', '/api/admin/img/scan');
  }

  async listCategoriesAndTags() {
    const [categories, tags] = await Promise.all([
      this.request('GET', '/api/admin/category/all'),
      this.request('GET', '/api/admin/tag/all'),
    ]);
    return { categories, tags };
  }

  getSiteMeta() {
    return this.request('GET', '/api/admin/meta');
  }

  getSiteInfo() {
    return this.request('GET', '/api/admin/meta/site');
  }

  manageCategory(params = {}) {
    const action = params.action;
    switch (action) {
      case 'create':
        return this.request('POST', '/api/admin/category', { body: { name: params.name } });
      case 'update': {
        const body = {};
        if (params.newName !== undefined) body.name = params.newName;
        if (params.private !== undefined) body.private = params.private;
        if (params.password !== undefined) body.password = params.password;
        if (params.sort !== undefined) body.sort = params.sort;
        if (Object.keys(body).length === 0) {
          throw new Error('At least one of newName, private, password, or sort is required for update action');
        }
        return this.request('PUT', `/api/admin/category/${requirePathSegment(params.name, 'name')}`, {
          body,
        });
      }
      case 'delete':
        return this.request('DELETE', `/api/admin/category/${requirePathSegment(params.name, 'name')}`);
      case 'sort':
        return this.request('PUT', '/api/admin/category', {
          body: { categories: params.categories },
        });
      case 'init_sort':
        return this.request('POST', '/api/admin/category/init-sort');
      default:
        throw new Error(`Unsupported category action: ${String(action)}`);
    }
  }

  manageTag(params = {}) {
    const action = params.action;
    switch (action) {
      case 'sync':
        return this.request('POST', '/api/admin/tag/sync');
      case 'rename':
        return this.request('PUT', `/api/admin/tag/${requirePathSegment(params.name, 'name')}`, {
          query: { value: params.newName },
        });
      case 'delete':
        return this.request('DELETE', `/api/admin/tag/${requirePathSegment(params.name, 'name')}`);
      default:
        throw new Error(`Unsupported tag action: ${String(action)}`);
    }
  }

  getAbout() {
    return this.request('GET', '/api/admin/meta/about');
  }

  updateAbout(content) {
    if (typeof content !== 'string') {
      throw new Error('content must be a string');
    }
    return this.request('PUT', '/api/admin/meta/about', { body: { content } });
  }

  listLinks() {
    return this.request('GET', '/api/admin/meta/link');
  }

  upsertLink(payload) {
    return this.request('PUT', '/api/admin/meta/link', { body: payload });
  }

  deleteLink(name) {
    return this.request('DELETE', `/api/admin/meta/link/${requirePathSegment(name, 'name')}`);
  }

  getMenus() {
    return this.request('GET', '/api/admin/meta/menu');
  }

  updateMenus(data) {
    return this.request('PUT', '/api/admin/meta/menu', { body: { data } });
  }

  resetMenus() {
    return this.request('POST', '/api/admin/meta/menu/reset');
  }

  getCommentStats() {
    return this.request('GET', '/api/admin/comment/stats');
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
    if (params.action === 'purge') {
      throw new Error('Use purge_comment with confirm: true for irreversible permanent deletion');
    }

    const target = normalizeCommentTarget(params);
    if (target.kind === 'batch') {
      if (!params.action) {
        throw new Error('action is required when moderating comments in batch');
      }
      if (params.status !== undefined || params.pinned !== undefined || params.content !== undefined) {
        throw new Error('status, pinned, and content are only supported for single-id moderation');
      }
      return this.request('POST', '/api/admin/comment/batch', {
        body: {
          action: params.action,
          ids: target.ids,
        },
      });
    }

    const { encodedId } = target;
    if (params.action === 'delete') {
      if (params.status !== undefined || params.pinned !== undefined || params.content !== undefined) {
        throw new Error('status, pinned, and content cannot be combined with delete action');
      }
      return this.request('DELETE', `/api/admin/comment/${encodedId}`);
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

  purgeComment(params = {}) {
    if (params.confirm !== true) {
      throw new Error('confirm: true is required to permanently purge comments');
    }

    const target = normalizeCommentTarget(params);
    if (target.kind === 'batch') {
      return this.request('POST', '/api/admin/comment/batch', {
        body: {
          action: 'purge',
          ids: target.ids,
        },
      });
    }

    return this.request('DELETE', `/api/admin/comment/${target.encodedId}/purge`);
  }

  replyComment(id, content) {
    const commentId = requirePositiveIntId(id, 'id');
    const text = String(content || '').trim();
    if (!text) {
      throw new Error('Reply content is required');
    }
    return this.request('POST', `/api/admin/comment/${commentId}/reply`, {
      body: { content: text },
    });
  }

  previewPublicMask(text) {
    if (typeof text !== 'string') {
      throw new Error('text must be a string');
    }
    return this.request('POST', '/api/admin/setting/public-mask/preview', {
      body: { text },
    });
  }

  listPipelines() {
    return this.request('GET', '/api/admin/pipeline');
  }

  getPipelineConfig() {
    return this.request('GET', '/api/admin/pipeline/config');
  }

  getPipeline(id) {
    return this.request('GET', `/api/admin/pipeline/${requirePositiveIntId(id, 'id')}`);
  }

  listPipelineLogs(params = {}) {
    return this.request('GET', '/api/admin/log', {
      query: {
        event: 'runPipeline',
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      },
    });
  }

  createPipelineDraft(payload = {}) {
    // Always force enabled=false client-side so MCP drafts require human approval in Admin.
    return this.request('POST', '/api/admin/pipeline', {
      body: {
        ...payload,
        enabled: false,
      },
    });
  }

  updatePipelineDraft(id, payload = {}) {
    const { enabled, ...rest } = payload || {};
    const body = {
      ...rest,
      ...(enabled === false ? { enabled: false } : {}),
    };
    return this.request('PUT', `/api/admin/pipeline/${requirePositiveIntId(id, 'id')}`, {
      body,
    });
  }

  listNavCategories(params = {}) {
    const hasPagination = params.page !== undefined || params.pageSize !== undefined;
    return this.request('GET', '/api/admin/nav-category', {
      query: hasPagination
        ? {
            page: params.page ?? 1,
            pageSize: params.pageSize ?? 20,
          }
        : undefined,
    });
  }

  createNavCategory(payload) {
    return this.request('POST', '/api/admin/nav-category', { body: payload });
  }

  updateNavCategory(id, payload) {
    return this.request('PUT', `/api/admin/nav-category/${requirePathSegment(id, 'id')}`, {
      body: payload,
    });
  }

  deleteNavCategory(id) {
    return this.request('DELETE', `/api/admin/nav-category/${requirePathSegment(id, 'id')}`);
  }

  sortNavCategories(categories) {
    return this.request('PUT', '/api/admin/nav-category/sort/update', {
      body: { categories },
    });
  }

  listNavTools(params = {}) {
    const hasPagination = params.page !== undefined || params.pageSize !== undefined;
    return this.request('GET', '/api/admin/nav-tool', {
      query: {
        ...(hasPagination
          ? {
              page: params.page ?? 1,
              pageSize: params.pageSize ?? 20,
            }
          : {}),
        categoryId: params.categoryId,
      },
    });
  }

  createNavTool(payload) {
    return this.request('POST', '/api/admin/nav-tool', { body: payload });
  }

  updateNavTool(id, payload) {
    return this.request('PUT', `/api/admin/nav-tool/${requirePathSegment(id, 'id')}`, {
      body: payload,
    });
  }

  deleteNavTool(id) {
    return this.request('DELETE', `/api/admin/nav-tool/${requirePathSegment(id, 'id')}`);
  }

  sortNavTools(tools) {
    return this.request('PUT', '/api/admin/nav-tool/sort/update', {
      body: { tools },
    });
  }

  listSeries(params = {}) {
    return this.request('GET', '/api/admin/series', {
      query: {
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
        status: params.status,
        keyword: params.keyword,
      },
    });
  }

  getSeries(id) {
    return this.request('GET', `/api/admin/series/${requirePositiveIntId(id, 'id')}`);
  }

  createSeries(payload) {
    return this.request('POST', '/api/admin/series', { body: payload });
  }

  updateSeries(id, payload) {
    return this.request('PATCH', `/api/admin/series/${requirePositiveIntId(id, 'id')}`, {
      body: payload,
    });
  }

  setSeriesItems(id, payload) {
    return this.request('PUT', `/api/admin/series/${requirePositiveIntId(id, 'id')}/items`, {
      body: payload,
    });
  }

  deleteSeries(id) {
    return this.request('DELETE', `/api/admin/series/${requirePositiveIntId(id, 'id')}`);
  }

  getBlogAnalytics(params = {}) {
    return this.request('GET', '/api/admin/analysis', {
      query: {
        tab: params.tab ?? 'overview',
        overviewDataNum: params.overviewDataNum,
        viewerDataNum: params.viewerDataNum,
        articleTabDataNum: params.articleTabDataNum,
      },
    });
  }

  getWelcomeInsights(params = {}) {
    return this.request('GET', '/api/admin/welcome/insights', {
      query: {
        days: params.days ?? 7,
        limit: params.limit ?? 5,
      },
    });
  }

  triggerIsr() {
    return this.request('POST', '/api/admin/isr');
  }

  getIsrSetting() {
    return this.request('GET', '/api/admin/isr');
  }

  getSearchIndexStatus() {
    return this.request('GET', '/api/admin/search/status');
  }
}
