import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { createHash } from 'crypto';
import { formatCacheTags, toCacheTag } from 'src/utils/cacheTag';
import { COMMENT_LIMITS } from 'src/types/comment.dto';
import { parseCommentTargetKey } from 'src/utils/commentInput';

const setEdgeCacheHeaders = (res: Response, browserValue: string, cdnValue: string) => {
  res.setHeader('Cache-Control', browserValue);
  res.setHeader('CDN-Cache-Control', cdnValue);
  res.setHeader('Cloudflare-CDN-Cache-Control', cdnValue);
};

const setNoStoreHeaders = (res: Response) => {
  setEdgeCacheHeaders(res, 'no-store', 'no-store');
};

const setPrivateNoStoreHeaders = (res: Response) => {
  setEdgeCacheHeaders(res, 'private, no-store', 'no-store');
  res.setHeader('Vary', 'Cookie');
};

/**
 * Cache headers are set before the handler runs. If the handler then fails
 * (429 rate limit, 404 closed thread, ...), switch to no-store just before the
 * headers are sent so a CDN never serves one visitor's error to everyone.
 */
const keepErrorsUncached = (res: Response) => {
  const writeHead = res.writeHead;
  if (typeof writeHead !== 'function') return;
  res.writeHead = function (this: Response, ...args: any[]) {
    const status = typeof args[0] === 'number' ? args[0] : res.statusCode;
    if (status >= 400) setNoStoreHeaders(res);
    return (writeHead as any).apply(this, args);
  } as Response['writeHead'];
};

const AUTH_COOKIE_NAMES = new Set([
  'auth',
  'authorization',
  'connect.sid',
  'next-auth.session-token',
  'session',
  'session-id',
  'session_id',
  'sessionid',
  'token',
]);

const hasAuthenticatedCookie = (cookieHeader?: string | string[]) => {
  if (!cookieHeader) {
    return false;
  }

  const raw = Array.isArray(cookieHeader) ? cookieHeader.join(';') : cookieHeader;
  return raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .some((part) => {
      const [name] = part.split('=');
      const normalizedName = name?.trim().toLowerCase();
      if (!normalizedName) {
        return false;
      }
      return (
        AUTH_COOKIE_NAMES.has(normalizedName) ||
        normalizedName.endsWith('.token') ||
        normalizedName.endsWith('_token') ||
        normalizedName.endsWith('-token') ||
        normalizedName.includes('session-token') ||
        normalizedName.startsWith('__secure-next-auth') ||
        normalizedName.startsWith('__host-next-auth')
      );
    });
};

const AUTH_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'token',
  'x-token',
  'x-api-key',
  'api-key',
]);

const hasAuthLikeHeader = (headers: Request['headers'] = {}) => {
  return Object.keys(headers).some((rawName) => {
    const name = rawName.toLowerCase();
    if (AUTH_HEADER_NAMES.has(name)) {
      return true;
    }
    if (name.startsWith('x-') && (name.includes('token') || name.includes('auth'))) {
      return true;
    }
    return name.endsWith('-token') || name.endsWith('_token') || name.includes('api-key');
  });
};

const buildStrongEtag = (body: unknown) =>
  `"${createHash('sha1')
    .update(JSON.stringify(body) || '')
    .digest('hex')}"`;

const collectLatestTimestamp = (payload: unknown): number | null => {
  let latest: number | null = null;

  const visit = (value: unknown) => {
    if (!value) {
      return;
    }

    if (Array.isArray(value)) {
      value.forEach((item) => visit(item));
      return;
    }

    if (typeof value !== 'object') {
      return;
    }

    for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
      if (['updatedAt', 'createdAt', 'lastVisitedTime'].includes(key)) {
        const time = new Date(nestedValue as any).getTime();
        if (!Number.isNaN(time)) {
          latest = latest === null ? time : Math.max(latest, time);
        }
      }
      visit(nestedValue);
    }
  };

  visit(payload);
  return latest;
};

const normalizeEtagHeader = (value?: string | string[]) => {
  if (!value) {
    return [];
  }
  const raw = Array.isArray(value) ? value.join(',') : value;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

const decodeCacheSegment = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const applyPublicValidators = (req: Request, res: Response) => {
  const originalJson = res.json.bind(res);

  res.json = ((body: unknown) => {
    const existingEtag = typeof res.getHeader === 'function' ? res.getHeader('ETag') : undefined;
    const etag = existingEtag || buildStrongEtag(body);
    if (!existingEtag) {
      res.setHeader('ETag', etag as string);
    }

    if (!res.getHeader('Last-Modified')) {
      const latest = collectLatestTimestamp(body);
      if (latest !== null) {
        res.setHeader('Last-Modified', new Date(latest).toUTCString());
      }
    }

    const requestEtags = normalizeEtagHeader(req.headers['if-none-match']);
    const responseEtag = String(res.getHeader('ETag') || '');
    const lastModifiedValue = res.getHeader('Last-Modified');
    const requestModifiedSince = req.headers['if-modified-since'];

    if (responseEtag && requestEtags.includes(responseEtag)) {
      res.status(304);
      return res.send();
    }

    // RFC 7232: If-Modified-Since is ignored when If-None-Match is present. Otherwise a
    // changed body with unchanged timestamps (e.g. new masking rules) would still 304.
    if (!requestEtags.length && lastModifiedValue && requestModifiedSince) {
      const current = new Date(String(lastModifiedValue)).getTime();
      const requested = new Date(String(requestModifiedSince)).getTime();
      if (!Number.isNaN(current) && !Number.isNaN(requested) && current <= requested) {
        res.status(304);
        return res.send();
      }
    }

    return originalJson(body);
  }) as any;
};

const toQueryValueList = (value: unknown) => {
  if (value === undefined || value === null) {
    return [];
  }

  return (Array.isArray(value) ? value : [value])
    .flatMap((item) => String(item).split(','))
    .map((item) => item.trim())
    .filter(Boolean);
};

const COMMENT_PATH = '/api/public/comment';

/** Lower-cased comment sub-path without a trailing slash, or null for other paths. */
const getCommentRoute = (lowerPath: string) => {
  if (lowerPath !== COMMENT_PATH && !lowerPath.startsWith(`${COMMENT_PATH}/`)) {
    return null;
  }
  return lowerPath.slice(COMMENT_PATH.length).replace(/\/+$/, '') || '/';
};

/** One tag per valid comment target; the provider purges `comment:<target>` on change. */
const getCommentTargetTags = (value: unknown) =>
  toQueryValueList(value)
    .slice(0, COMMENT_LIMITS.countMaxTargets)
    .map((item) => parseCommentTargetKey(item))
    .filter(Boolean)
    .map((target) => toCacheTag('comment', target.key));

const getPublicCacheTags = (path: string, query: Record<string, unknown> = {}) => {
  const tags = ['public-api'];
  // Express and Caddy route case-insensitively, so structural checks ignore case
  // while captured name segments keep their original spelling.
  const lowerPath = path.toLowerCase();
  const articleMatch = path.match(/^\/api\/public\/article\/([^/]+)$/i);
  const articleMarkdownMatch = path.match(/^\/api\/public\/article\/([^/]+)\/markdown$/i);
  const navMatch = path.match(/^\/api\/public\/article\/([^/]+)\/nav$/i);
  const articleSeriesMatch = path.match(/^\/api\/public\/article\/([^/]+)\/series$/i);
  const seriesDetailMatch = path.match(/^\/api\/public\/series\/([^/]+)$/i);
  const seriesItemsMatch = path.match(/^\/api\/public\/series\/([^/]+)\/items$/i);
  const engagementMatch = path.match(/^\/api\/public\/article\/([^/]+)\/engagement$/i);
  const fragmentsMatch = path.match(/^\/api\/public\/article\/([^/]+)\/fragments$/i);
  const viewerMatch = path.match(/^\/api\/public\/article\/viewer\/([^/]+)$/i);
  const tagArticlesMatch = path.match(/^\/api\/public\/tag-articles\/([^/]+)$/i);
  const categoryArticlesMatch = path.match(/^\/api\/public\/category\/([^/]+)\/articles$/i);
  const timelineArticlesMatch = path.match(/^\/api\/public\/timeline\/([^/]+)\/articles$/i);
  const archiveMonthMatch = path.match(/^\/api\/public\/archive\/([^/]+)\/([^/]+)\/articles$/i);
  const categoryArchiveSummaryMatch = path.match(
    /^\/api\/public\/category\/([^/]+)\/archive\/summary$/i,
  );
  const categoryArchiveMonthMatch = path.match(
    /^\/api\/public\/category\/([^/]+)\/archive\/([^/]+)\/([^/]+)\/articles$/i,
  );
  const tagArchiveSummaryMatch = path.match(/^\/api\/public\/tag\/([^/]+)\/archive\/summary$/i);
  const tagArchiveMonthMatch = path.match(
    /^\/api\/public\/tag\/([^/]+)\/archive\/([^/]+)\/([^/]+)\/articles$/i,
  );

  if (articleMatch) {
    tags.push('article-shell', toCacheTag('post', articleMatch[1]));
  }
  if (articleMarkdownMatch) {
    tags.push('article-shell', toCacheTag('post', articleMarkdownMatch[1]));
  }
  if (navMatch) {
    tags.push('article-nav', toCacheTag('post', navMatch[1]));
  }
  if (articleSeriesMatch) {
    tags.push('article-series', toCacheTag('post', articleSeriesMatch[1]));
  }
  if (lowerPath === '/api/public/series') {
    tags.push('series-list');
  }
  if (lowerPath === '/api/public/works') {
    tags.push('works-list');
  }
  if (seriesDetailMatch) {
    tags.push('series-detail', toCacheTag('series', decodeCacheSegment(seriesDetailMatch[1])));
  }
  if (seriesItemsMatch) {
    tags.push('series-items', toCacheTag('series', decodeCacheSegment(seriesItemsMatch[1])));
  }
  if (engagementMatch) {
    tags.push(
      'article-engagement',
      toCacheTag('post', engagementMatch[1]),
      toCacheTag('post-comments', engagementMatch[1]),
    );
  }
  if (fragmentsMatch) {
    tags.push(
      'article-fragments',
      'article-ranking',
      toCacheTag('post', fragmentsMatch[1]),
      toCacheTag('post-comments', fragmentsMatch[1]),
    );
  }
  if (viewerMatch) {
    tags.push('article-engagement', toCacheTag('post', viewerMatch[1]));
  }
  if (tagArticlesMatch) {
    tags.push('tag-articles', toCacheTag('tag', decodeCacheSegment(tagArticlesMatch[1])));
  }
  if (categoryArticlesMatch) {
    tags.push(
      'category-articles',
      toCacheTag('category', decodeCacheSegment(categoryArticlesMatch[1])),
    );
  }
  if (timelineArticlesMatch) {
    tags.push(
      'timeline-articles',
      toCacheTag('timeline', decodeCacheSegment(timelineArticlesMatch[1])),
    );
  }
  if (archiveMonthMatch) {
    tags.push(
      'archive-month',
      toCacheTag('archive-month', `${archiveMonthMatch[1]}-${archiveMonthMatch[2]}`),
    );
  }
  if (lowerPath === '/api/public/article') {
    tags.push('article-listing', 'site-stats');
    const categories = toQueryValueList(query.category);
    const tagFilters = toQueryValueList(query.tags);

    if (!categories.length && !tagFilters.length) {
      tags.push('home');
    }

    for (const category of categories) {
      tags.push(toCacheTag('category', decodeCacheSegment(category)));
    }
    for (const tag of tagFilters) {
      tags.push(toCacheTag('tag', decodeCacheSegment(tag)));
    }
  }
  if (lowerPath === '/api/public/site-stats') {
    tags.push('site-stats');
  }
  if (lowerPath === '/api/public/meta') {
    tags.push('public-meta');
  }
  if (lowerPath === '/api/public/site-info') {
    tags.push('site-info');
  }
  if (lowerPath === '/api/public/custompage/all') {
    tags.push('custom-page-list');
  }
  if (lowerPath === '/api/public/custompage') {
    tags.push('custom-page');
  }
  if (lowerPath === '/api/public/category/summary') {
    tags.push('category-summary');
  }
  if (lowerPath === '/api/public/archive/summary') {
    tags.push('archive-summary');
  }
  if (categoryArchiveSummaryMatch) {
    const category = decodeCacheSegment(categoryArchiveSummaryMatch[1]);
    tags.push(
      'archive-summary',
      toCacheTag('category-archive-summary', category),
      toCacheTag('category', category),
    );
  }
  if (categoryArchiveMonthMatch) {
    const category = decodeCacheSegment(categoryArchiveMonthMatch[1]);
    const year = decodeCacheSegment(categoryArchiveMonthMatch[2]);
    const month = decodeCacheSegment(categoryArchiveMonthMatch[3]);
    tags.push(
      'archive-month',
      toCacheTag('category', category),
      toCacheTag('category-archive-month', `${category}-${year}-${month}`),
    );
  }
  if (lowerPath === '/api/public/category') {
    tags.push('category-list');
  }
  if (lowerPath === '/api/public/timeline/summary') {
    tags.push('timeline-summary');
  }
  if (lowerPath === '/api/public/timeline') {
    tags.push('timeline-list');
  }
  if (lowerPath === '/api/public/tags/hot') {
    tags.push('tag-hot');
  }
  if (lowerPath === '/api/public/tags/paginated' || lowerPath === '/api/public/tags/all') {
    tags.push('tag-list');
  }
  if (tagArchiveSummaryMatch) {
    const tag = decodeCacheSegment(tagArchiveSummaryMatch[1]);
    tags.push('archive-summary', toCacheTag('tag-archive-summary', tag), toCacheTag('tag', tag));
  }
  if (tagArchiveMonthMatch) {
    const tag = decodeCacheSegment(tagArchiveMonthMatch[1]);
    const year = decodeCacheSegment(tagArchiveMonthMatch[2]);
    const month = decodeCacheSegment(tagArchiveMonthMatch[3]);
    tags.push(
      'archive-month',
      toCacheTag('tag', tag),
      toCacheTag('tag-archive-month', `${tag}-${year}-${month}`),
    );
  }
  if (lowerPath === '/api/public/icon' || lowerPath.startsWith('/api/public/icon/')) {
    tags.push('icon-public');
  }
  if (lowerPath === '/api/public/music/setting' || lowerPath === '/api/public/music/list') {
    tags.push('music-public');
  }
  if (lowerPath.startsWith('/api/public/nav')) {
    tags.push('nav-public');
  }
  if (lowerPath.startsWith('/api/public/moment')) {
    tags.push('moment-public');
  }
  const commentRoute = getCommentRoute(lowerPath);
  if (commentRoute) {
    tags.push('comment-public');
    if (commentRoute === '/') {
      tags.push(...getCommentTargetTags(query.target));
    }
    if (commentRoute === '/count') {
      tags.push(...getCommentTargetTags(query.targets));
    }
  }
  return formatCacheTags(tags);
};

@Injectable()
export class PublicCacheMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const headers = req.headers || {};
    const normalizedPath = String(req.path || '')
      .toLowerCase()
      .replace(/\/+$/, '');

    if (
      /^\/api\/public\/article\/[^/]+\/reactions$/.test(normalizedPath) ||
      /^\/api\/public\/og\/(post|series)\/[^/]+$/.test(normalizedPath)
    ) {
      setPrivateNoStoreHeaders(res);
      return next();
    }

    if (!['GET', 'HEAD'].includes(req.method)) {
      setNoStoreHeaders(res);
      return next();
    }

    if (hasAuthLikeHeader(headers) || hasAuthenticatedCookie(headers.cookie)) {
      setNoStoreHeaders(res);
      return next();
    }

    const originalSetHeader = res.setHeader.bind(res);
    res.setHeader = ((name: string, value: string | readonly string[]) => {
      if (String(name).toLowerCase() === 'set-cookie') {
        setNoStoreHeaders(res);
      }
      return originalSetHeader(name, value as any);
    }) as any;

    applyPublicValidators(req, res);

    const rawPath = req.path;
    const cacheTags = getPublicCacheTags(rawPath, (req.query || {}) as Record<string, unknown>);
    const path = rawPath.toLowerCase();
    if (cacheTags) {
      res.setHeader('Cache-Tag', cacheTags);
    }

    if (path === '/api/public/search' || path === '/api/public/search/all') {
      setNoStoreHeaders(res);
      return next();
    }

    if (path === '/api/public/nav/admin-data') {
      setNoStoreHeaders(res);
      return next();
    }

    const commentRoute = getCommentRoute(path);
    if (commentRoute) {
      // Thread and count reads are identical for every visitor; a short edge TTL
      // keeps new comments visible quickly. Everything else here is per visitor.
      if (commentRoute === '/' || commentRoute === '/count') {
        setEdgeCacheHeaders(res, 'public, max-age=0, s-maxage=30', 'public, s-maxage=30');
        keepErrorsUncached(res);
      } else {
        setNoStoreHeaders(res);
      }
      return next();
    }

    if (path.startsWith('/api/public/moment')) {
      setEdgeCacheHeaders(
        res,
        'public, max-age=30, stale-while-revalidate=300',
        'public, s-maxage=300, stale-while-revalidate=300',
      );
      return next();
    }

    if (path.startsWith('/api/public/nav')) {
      setEdgeCacheHeaders(
        res,
        'public, max-age=60, stale-while-revalidate=900',
        'public, s-maxage=900, stale-while-revalidate=900',
      );
      return next();
    }

    if (
      path === '/api/public/viewer' ||
      path.startsWith('/api/public/article/viewer/') ||
      path.endsWith('/engagement') ||
      path.endsWith('/fragments')
    ) {
      setEdgeCacheHeaders(
        res,
        'public, max-age=15, stale-while-revalidate=300',
        'public, s-maxage=300, stale-while-revalidate=300',
      );
      return next();
    }

    setEdgeCacheHeaders(
      res,
      'public, max-age=60, stale-while-revalidate=86400',
      'public, s-maxage=3600, stale-while-revalidate=86400',
    );
    next();
  }
}
