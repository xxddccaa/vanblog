import { BadRequestException } from '@nestjs/common';

export const API_TOKEN_SCOPES = [
  'content:read',
  'content:write',
  'media:upload',
  'comment:moderate',
  'analytics:read',
  'meta:write',
  'pipeline:read',
  'pipeline:draft',
  'nav:write',
  'admin:full',
] as const;

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const DEFAULT_API_TOKEN_SCOPES: ApiTokenScope[] = [
  'content:read',
  'content:write',
  'media:upload',
  'comment:moderate',
];

const VALID_SCOPE_SET = new Set<string>(API_TOKEN_SCOPES);

export const normalizeRouteKey = (method: string, routePath: string): string => {
  const normalizedMethod = String(method || '').toLowerCase();
  let normalizedPath = String(routePath || '/').trim() || '/';
  normalizedPath = normalizedPath.replace(/\/{2,}/g, '/');
  if (normalizedPath.length > 1) {
    normalizedPath = normalizedPath.replace(/\/+$/, '');
  }
  return `${normalizedMethod}-${normalizedPath}`;
};

export const normalizeApiTokenScopes = (input?: unknown): ApiTokenScope[] => {
  if (input === undefined || input === null) {
    return [...DEFAULT_API_TOKEN_SCOPES];
  }
  if (!Array.isArray(input)) {
    throw new BadRequestException('API token scopes must be an array');
  }
  const selected = new Set<ApiTokenScope>();
  for (const rawScope of input) {
    if (typeof rawScope !== 'string' || !VALID_SCOPE_SET.has(rawScope)) {
      throw new BadRequestException(`Unsupported API token scope: ${String(rawScope)}`);
    }
    selected.add(rawScope as ApiTokenScope);
  }
  if (selected.size === 0) {
    throw new BadRequestException('At least one API token scope is required');
  }
  return API_TOKEN_SCOPES.filter((scope) => selected.has(scope));
};

const ALWAYS_ALLOWED_API_TOKEN_ROUTES = new Set<string>(['get-/api/admin/token/verify']);

const HIGH_RISK_ROUTE_PREFIXES = [
  'get-/api/admin/token',
  'post-/api/admin/token',
  'put-/api/admin/token',
  'delete-/api/admin/token',
  'get-/api/admin/backup',
  'post-/api/admin/backup',
  'put-/api/admin/backup',
  'delete-/api/admin/backup',
  'get-/api/admin/auto-backup',
  'post-/api/admin/auto-backup',
  'put-/api/admin/auto-backup',
  'delete-/api/admin/auto-backup',
  'get-/api/admin/auth',
  'post-/api/admin/auth',
  'put-/api/admin/auth',
  'delete-/api/admin/auth',
  'get-/api/admin/collaborator',
  'post-/api/admin/collaborator',
  'put-/api/admin/collaborator',
  'delete-/api/admin/collaborator',
  'get-/api/admin/setting',
  'post-/api/admin/setting',
  'put-/api/admin/setting',
  'delete-/api/admin/setting',
  'get-/api/admin/caddy',
  'post-/api/admin/caddy',
  'put-/api/admin/caddy',
  'delete-/api/admin/caddy',
  'get-/api/admin/pipeline',
  'post-/api/admin/pipeline',
  'put-/api/admin/pipeline',
  'delete-/api/admin/pipeline',
  'get-/api/admin/log',
  'post-/api/admin/log',
  'put-/api/admin/log',
  'delete-/api/admin/log',
  'get-/api/admin/customPage',
  'post-/api/admin/customPage',
  'put-/api/admin/customPage',
  'delete-/api/admin/customPage',
  'get-/api/admin/isr',
  'post-/api/admin/isr',
  'put-/api/admin/isr',
  'delete-/api/admin/isr',
  'get-/api/admin/ai-tagging',
  'post-/api/admin/ai-tagging',
  'put-/api/admin/ai-tagging',
  'delete-/api/admin/ai-tagging',
  'get-/api/admin/analysis',
  'get-/api/admin/welcome/insights',
  'get-/api/admin/search',
  'post-/api/admin/search',
  'put-/api/admin/search',
  'delete-/api/admin/search',
  'get-/api/admin/icon',
  'post-/api/admin/icon',
  'put-/api/admin/icon',
  'delete-/api/admin/icon',
  'get-/api/admin/nav-category',
  'post-/api/admin/nav-category',
  'put-/api/admin/nav-category',
  'delete-/api/admin/nav-category',
  'get-/api/admin/nav-tool',
  'post-/api/admin/nav-tool',
  'put-/api/admin/nav-tool',
  'delete-/api/admin/nav-tool',
  'get-/api/admin/music',
  'post-/api/admin/music',
  'put-/api/admin/music',
  'delete-/api/admin/music',
  'post-/api/admin/font',
  'get-/api/admin/comment/setting',
  'put-/api/admin/comment/setting',
  'post-/api/admin/comment/notify',
  'delete-/api/admin/img',
  'post-/api/admin/img/scan',
  'get-/api/admin/img/orphans',
  'post-/api/admin/img/orphans/delete',
  'post-/api/admin/article/fix-negative-ids',
  'post-/api/admin/article/cleanup-temp-ids',
  'post-/api/admin/article/cleanup-duplicate-pathnames',
  'post-/api/admin/article/reorder',
  'post-/api/admin/img/export',
  'get-/api/admin/img/export',
  'put-/api/admin/meta/site',
];

const SCOPE_ROUTE_ALLOWLIST: Record<Exclude<ApiTokenScope, 'admin:full'>, ReadonlySet<string>> = {
  'content:read': new Set([
    'get-/api/admin/article',
    'get-/api/admin/article/search',
    'get-/api/admin/article/:id',
    'get-/api/admin/article/:id/revisions',
    'get-/api/admin/article/:id/revisions/:revisionId',
    'post-/api/admin/article/searchByLink',
    'get-/api/admin/draft',
    'get-/api/admin/draft/search',
    'get-/api/admin/draft/:id',
    'get-/api/admin/draft/:id/revisions',
    'get-/api/admin/draft/:id/revisions/:revisionId',
    'get-/api/admin/moment',
    'get-/api/admin/moment/:id',
    'get-/api/admin/document',
    'get-/api/admin/document/search',
    'get-/api/admin/document/tree',
    'get-/api/admin/document/libraries',
    'get-/api/admin/document/library/:id',
    'get-/api/admin/document/:id',
    'get-/api/admin/document/:id/revisions',
    'get-/api/admin/document/:id/revisions/:revisionId',
    'get-/api/admin/category/all',
    'get-/api/admin/category/:name',
    'get-/api/admin/tag/all',
    'get-/api/admin/tag/paginated',
    'get-/api/admin/tag/hot',
    'get-/api/admin/tag/search',
    'get-/api/admin/tag/:name',
    'get-/api/admin/meta',
    'get-/api/admin/search/all',
    'get-/api/admin/series',
    'get-/api/admin/series/:id',
  ]),
  'content:write': new Set([
    'post-/api/admin/article',
    'put-/api/admin/article/:id',
    'post-/api/admin/article/:id/revisions/:revisionId/restore',
    'post-/api/admin/article/batch-update',
    'delete-/api/admin/article/:id',
    'post-/api/admin/draft',
    'put-/api/admin/draft/:id',
    'post-/api/admin/draft/:id/revisions/:revisionId/restore',
    'post-/api/admin/draft/batch-update',
    'delete-/api/admin/draft/:id',
    'post-/api/admin/draft/publish',
    'post-/api/admin/draft/:id/schedule',
    'post-/api/admin/draft/:id/convert-to-document',
    'post-/api/admin/moment',
    'put-/api/admin/moment/:id',
    'delete-/api/admin/moment/:id',
    'post-/api/admin/document',
    'put-/api/admin/document/:id',
    'post-/api/admin/document/:id/revisions/:revisionId/restore',
    'put-/api/admin/document/:id/move',
    'delete-/api/admin/document/:id',
    'post-/api/admin/document/:id/convert-to-draft',
    'post-/api/admin/setting/public-mask/preview',
    'post-/api/admin/series',
    'patch-/api/admin/series/:id',
    'delete-/api/admin/series/:id',
    'put-/api/admin/series/:id/items',
  ]),
  'media:upload': new Set([
    'post-/api/admin/img/upload',
    'get-/api/admin/img/all',
    'get-/api/admin/img',
  ]),
  'comment:moderate': new Set([
    'get-/api/admin/comment',
    'get-/api/admin/comment/stats',
    'post-/api/admin/comment/batch',
    'patch-/api/admin/comment/:id',
    'delete-/api/admin/comment/:id',
    'delete-/api/admin/comment/:id/purge',
    'post-/api/admin/comment/:id/reply',
  ]),
  'analytics:read': new Set([
    'get-/api/admin/analysis',
    'get-/api/admin/welcome/insights',
  ]),
  'meta:write': new Set([
    'post-/api/admin/category',
    'put-/api/admin/category/:name',
    'put-/api/admin/category',
    'delete-/api/admin/category/:name',
    'post-/api/admin/category/init-sort',
    'post-/api/admin/tag/sync',
    'put-/api/admin/tag/:name',
    'delete-/api/admin/tag/:name',
    'get-/api/admin/meta/about',
    'put-/api/admin/meta/about',
    'get-/api/admin/meta/link',
    'put-/api/admin/meta/link',
    'post-/api/admin/meta/link',
    'delete-/api/admin/meta/link/:name',
    'get-/api/admin/meta/social',
    'get-/api/admin/meta/social/types',
    'put-/api/admin/meta/social',
    'post-/api/admin/meta/social',
    'delete-/api/admin/meta/social/:type',
    'get-/api/admin/meta/menu',
    'put-/api/admin/meta/menu',
    'post-/api/admin/meta/menu/reset',
    'get-/api/admin/meta/reward',
    'put-/api/admin/meta/reward',
    'post-/api/admin/meta/reward',
    'delete-/api/admin/meta/reward/:name',
    'get-/api/admin/meta/site',
  ]),
  'pipeline:read': new Set([
    'get-/api/admin/pipeline',
    'get-/api/admin/pipeline/config',
    'get-/api/admin/pipeline/:id',
    'get-/api/admin/log',
  ]),
  'pipeline:draft': new Set([
    'post-/api/admin/pipeline',
    'put-/api/admin/pipeline/:id',
  ]),
  'nav:write': new Set([
    'get-/api/admin/nav-category',
    'get-/api/admin/nav-category/:id',
    'post-/api/admin/nav-category',
    'put-/api/admin/nav-category/:id',
    'delete-/api/admin/nav-category/:id',
    'put-/api/admin/nav-category/sort/update',
    'get-/api/admin/nav-tool',
    'get-/api/admin/nav-tool/:id',
    'post-/api/admin/nav-tool',
    'put-/api/admin/nav-tool/:id',
    'delete-/api/admin/nav-tool/:id',
    'put-/api/admin/nav-tool/sort/update',
  ]),
};

export const isRouteAllowedForApiTokenScopes = (
  normalizedRouteKey: string,
  scopes?: string[] | null,
): boolean => {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return false;
  }
  const hasAnyValidScope = scopes.some((scope) => VALID_SCOPE_SET.has(scope));
  if (!hasAnyValidScope) {
    return false;
  }
  if (ALWAYS_ALLOWED_API_TOKEN_ROUTES.has(normalizedRouteKey)) {
    return true;
  }
  if (scopes.includes('admin:full')) {
    return true;
  }
  const isAllowedByHeldScope = scopes.some((scope) => {
    if (scope === 'admin:full') {
      return true;
    }
    const allowedRoutes = SCOPE_ROUTE_ALLOWLIST[scope as Exclude<ApiTokenScope, 'admin:full'>];
    return Boolean(allowedRoutes?.has(normalizedRouteKey));
  });
  if (isAllowedByHeldScope) {
    return true;
  }
  // Explicitly reject high-risk prefixes and fail closed for every non-allowlisted route.
  if (HIGH_RISK_ROUTE_PREFIXES.some((prefix) => normalizedRouteKey.startsWith(prefix))) {
    return false;
  }
  return false;
};
