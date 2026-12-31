import type { NextFunction, Request, Response } from 'express';
import { normalizePrivateSitePath } from '../private-site/private-site.middleware';
import {
  resolveInternalRequestSecret,
  type PrivateSiteProvider,
} from '../private-site/private-site.provider';

export const PUBLIC_API_INTERNAL_ONLY_ENV = 'VANBLOG_PUBLIC_API_INTERNAL_ONLY';
export const PUBLIC_RSS_ENABLED_ENV = 'VANBLOG_PUBLIC_RSS_ENABLED';

/**
 * Browser-facing GET endpoints under `/api/public/*` that must stay reachable
 * to visitors without an internal SSR secret. Raw article/meta/archive dumps
 * stay internal-only by default.
 */
const INTERACTIVE_GET_EXACT_PATHS = new Set([
  '/api/public/site-info',
  '/api/public/site-stats',
  '/api/public/private-site/access',
  '/api/public/viewer',
  '/api/public/search',
  '/api/public/works',
  '/api/public/tags/paginated',
  '/api/public/nav/data',
  '/api/public/icon',
  '/api/public/music/setting',
  '/api/public/music/list',
  '/api/public/moment',
  '/api/public/comment',
  '/api/public/comment/count',
  '/api/public/comment/identity',
  '/api/public/comment/liked',
]);

const INTERACTIVE_GET_PATTERNS = [
  /^\/api\/public\/icon\/[^/]+$/,
  /^\/api\/public\/article\/viewer\/[^/]+$/,
  /^\/api\/public\/article\/[^/]+\/(engagement|fragments|nav|series|reactions|markdown)$/,
  /^\/api\/public\/comment\/[^/]+\/replies$/,
  /^\/api\/public\/og\/(post|series)\/[^/]+$/,
  /^\/api\/public\/series\/[^/]+\/items$/,
  /^\/api\/public\/timeline\/[^/]+\/articles$/,
  /^\/api\/public\/category\/[^/]+\/articles$/,
];

const INTERACTIVE_POST_EXACT_PATHS = new Set([
  '/api/public/viewer',
  '/api/public/verify-admin-token',
  '/api/public/comment',
  '/api/public/comment/image',
]);

const INTERACTIVE_POST_PATTERNS = [
  /^\/api\/public\/comment\/[^/]+\/like$/,
  /^\/api\/public\/comment\/[^/]+\/moderate$/,
  /^\/api\/public\/article\/[^/]+$/,
  /^\/api\/public\/article\/[^/]+\/admin$/,
  /^\/api\/public\/article\/[^/]+\/reactions$/,
];

export const isPublicApiInternalOnlyEnabled = (): boolean => {
  const configured = process.env[PUBLIC_API_INTERNAL_ONLY_ENV];
  if (configured === 'false') {
    return false;
  }
  if (configured === 'true') {
    return true;
  }
  // Fail closed when NODE_ENV is unset; only skip automatically in explicit NODE_ENV=development without a shared secret.
  if (process.env.NODE_ENV === 'development' && !resolveInternalRequestSecret()) {
    return false;
  }
  return true;
};

export const isPublicRssEnabled = (): boolean =>
  process.env[PUBLIC_RSS_ENABLED_ENV] === 'true';

const stripTrailingSlash = (normalizedPath: string): string =>
  normalizedPath.length > 1 ? normalizedPath.replace(/\/+$/, '') : normalizedPath;

export const isPublicApiPath = (
  rawUrl: string,
): { isPublicApi: boolean; normalizedPath: string | null } => {
  const rawPathname = String(rawUrl || '/').split('?')[0];
  const normalized = normalizePrivateSitePath(rawPathname);
  if (normalized === null) {
    const collapsed = rawPathname.replace(/\/{2,}/g, '/');
    return {
      isPublicApi: /^\/api\/public(?:\/|$)/i.test(collapsed),
      normalizedPath: null,
    };
  }
  return {
    isPublicApi: normalized === '/api/public' || normalized.startsWith('/api/public/'),
    normalizedPath: normalized,
  };
};

export const isPublicApiInteractiveRequest = (method: string, rawUrl: string): boolean => {
  const normalized = normalizePrivateSitePath(rawUrl);
  if (normalized === null) {
    return false;
  }
  const routePath = stripTrailingSlash(normalized);
  const rawMethod = String(method || 'GET').toUpperCase();
  const normalizedMethod = rawMethod === 'HEAD' ? 'GET' : rawMethod;

  if (normalizedMethod === 'GET') {
    return (
      INTERACTIVE_GET_EXACT_PATHS.has(routePath) ||
      INTERACTIVE_GET_PATTERNS.some((pattern) => pattern.test(routePath))
    );
  }
  if (normalizedMethod === 'POST') {
    return (
      INTERACTIVE_POST_EXACT_PATHS.has(routePath) ||
      INTERACTIVE_POST_PATTERNS.some((pattern) => pattern.test(routePath))
    );
  }
  return false;
};

/**
 * Restricts non-interactive `/api/public/*` data endpoints to internal Next.js SSR
 * requests or authenticated admin sessions when `VANBLOG_PUBLIC_API_INTERNAL_ONLY`
 * is not explicitly disabled.
 */
export const createPublicApiGuardMiddleware = (provider: PrivateSiteProvider) => {
  let warnedDevBypass = false;

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isPublicApiInternalOnlyEnabled()) {
        if (!warnedDevBypass && process.env[PUBLIC_API_INTERNAL_ONLY_ENV] !== 'false') {
          warnedDevBypass = true;
          console.warn(
            '[PublicApiGuard] Disabled in NODE_ENV=development without VANBLOG_SHARED_SECRET/VANBLOG_ISR_TOKEN so standalone local SSR stays reachable.',
          );
        }
        return next();
      }
      const rawUrl = req.originalUrl || req.url;
      const { isPublicApi, normalizedPath } = isPublicApiPath(rawUrl);
      if (!isPublicApi) {
        return next();
      }
      if (normalizedPath && isPublicApiInteractiveRequest(req.method, rawUrl)) {
        return next();
      }
      if (provider.isInternalRequest(req)) {
        return next();
      }
      const token = provider.extractToken(req);
      if (token && (await provider.isAuthorizedToken(token))) {
        return next();
      }
      res.status(404).json({
        statusCode: 404,
        message: 'Not Found',
      });
    } catch (error) {
      next(error);
    }
  };
};

/** Disables `/rss/*` static feeds unless `VANBLOG_PUBLIC_RSS_ENABLED=true`. */
export const createPublicRssGuard =
  () => (_req: Request, res: Response, next: NextFunction) => {
    if (isPublicRssEnabled()) {
      return next();
    }
    res.status(404).type('text/plain').send('Not Found');
  };
