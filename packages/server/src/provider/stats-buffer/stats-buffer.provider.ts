import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import dayjs from 'dayjs';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import {
  COMMENT_LIKES_ACTOR_KEY,
  COMMENT_LIKES_DELTA_KEY,
  CommentProvider,
} from 'src/provider/comment/comment.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { PublicDataCacheProvider } from 'src/provider/public-data-cache/public-data-cache.provider';
import { ViewerProvider } from 'src/provider/viewer/viewer.provider';
import { VisitProvider } from 'src/provider/visit/visit.provider';
import { isTrue } from 'src/utils/isTrue';

export const VIEWER_SITE_DELTA_KEY = 'stats:buffer:viewer:site';
export const VIEWER_PATH_DELTA_KEY = 'stats:buffer:viewer:path';
export const VIEWER_PATH_META_KEY = 'stats:buffer:viewer:path:meta';
export const VIEWER_FLUSH_INTERVAL_MS = 30_000;

@Injectable()
export class StatsBufferProvider implements OnModuleDestroy {
  private readonly logger = new Logger(StatsBufferProvider.name);
  private flushAllPromise: Promise<void> | null = null;
  private flushViewersPromise: Promise<void> | null = null;
  private cachedSiteBase: { viewer: number; visited: number; expiresAt: number } | null = null;

  constructor(
    private readonly cacheProvider: CacheProvider,
    private readonly metaProvider: MetaProvider,
    private readonly articleProvider: ArticleProvider,
    private readonly viewerProvider: ViewerProvider,
    private readonly visitProvider: VisitProvider,
    @Optional()
    @Inject(forwardRef(() => CommentProvider))
    private readonly commentProvider?: CommentProvider,
    @Optional()
    private readonly publicDataCacheProvider?: PublicDataCacheProvider,
  ) {}

  @Interval(VIEWER_FLUSH_INTERVAL_MS)
  async handleScheduledFlush() {
    await this.flushAll('interval');
  }

  async onModuleDestroy() {
    const maxDrainPasses = 3;
    for (let pass = 0; pass < maxDrainPasses; pass += 1) {
      await this.flushAll('shutdown');
      try {
        const [site, paths] = await Promise.all([
          this.cacheProvider.hgetall(VIEWER_SITE_DELTA_KEY),
          this.cacheProvider.hgetall(VIEWER_PATH_DELTA_KEY),
        ]);
        const hasRemaining =
          Object.values(site || {}).some((value) => Math.trunc(Number(value || 0)) > 0) ||
          Object.values(paths || {}).some((value) => Math.trunc(Number(value || 0)) > 0);
        if (!hasRemaining) {
          break;
        }
      } catch {
        break;
      }
    }
  }

  invalidateSiteBaseCache() {
    this.cachedSiteBase = null;
  }

  async clearAllBuffers(): Promise<void> {
    if (this.flushAllPromise) {
      await this.flushAllPromise.catch(() => undefined);
    }
    if (this.flushViewersPromise) {
      await this.flushViewersPromise.catch(() => undefined);
    }
    if (this.commentProvider) {
      await this.commentProvider.waitForLikeIdle();
    }
    this.invalidateSiteBaseCache();
    await this.cacheProvider.hpopMany([
      VIEWER_SITE_DELTA_KEY,
      VIEWER_PATH_DELTA_KEY,
      VIEWER_PATH_META_KEY,
      COMMENT_LIKES_ACTOR_KEY,
      COMMENT_LIKES_DELTA_KEY,
    ]);
  }

  private async getSiteBaseTotals() {
    if (this.cachedSiteBase && this.cachedSiteBase.expiresAt > Date.now()) {
      return {
        viewer: this.cachedSiteBase.viewer,
        visited: this.cachedSiteBase.visited,
      };
    }
    const base = await this.metaProvider.getViewer();
    const viewer = Number(base?.viewer || 0);
    const visited = Number(base?.visited || 0);
    this.cachedSiteBase = {
      viewer,
      visited,
      expiresAt: Date.now() + VIEWER_FLUSH_INTERVAL_MS,
    };
    return { viewer, visited };
  }

  async getSiteViewerSnapshot() {
    const [base, pending] = await Promise.all([
      this.metaProvider.getViewer(),
      this.cacheProvider.hgetall(VIEWER_SITE_DELTA_KEY),
    ]);
    return {
      viewer: Number(base?.viewer || 0) + Number(pending?.viewer || 0),
      visited: Number(base?.visited || 0) + Number(pending?.visited || 0),
    };
  }

  async getBufferedVisitDelta(pathname: string): Promise<{
    viewer: number;
    visited: number;
    lastVisitedTime: Date | null;
  }> {
    const totals = await this.getBufferedPathTotalsMap();
    return (
      totals.get(pathname) || {
        viewer: 0,
        visited: 0,
        lastVisitedTime: null,
      }
    );
  }

  async getBufferedPathTotalsMap(): Promise<
    Map<string, { viewer: number; visited: number; lastVisitedTime: Date | null }>
  > {
    const [deltaHash, metaHash] = await Promise.all([
      this.cacheProvider.hgetall(VIEWER_PATH_DELTA_KEY),
      this.cacheProvider.hgetall(VIEWER_PATH_META_KEY),
    ]);
    const totals = new Map<
      string,
      { viewer: number; visited: number; lastVisitedTime: Date | null }
    >();
    const entries = new Map<
      string,
      {
        pathname: string;
        viewerDelta: number;
        visitedDelta: number;
        lastVisitedTime?: string;
      }
    >();

    for (const [field, rawValue] of Object.entries(deltaHash || {})) {
      const parsed = this.parsePathDeltaField(field);
      if (!parsed) {
        continue;
      }
      const key = `${parsed.date}\0${parsed.pathname}`;
      const existing = entries.get(key) || {
        pathname: parsed.pathname,
        viewerDelta: 0,
        visitedDelta: 0,
      };
      const delta = Math.max(0, Math.trunc(Number(rawValue || 0)));
      if (parsed.kind === 'v') {
        existing.viewerDelta += delta;
      } else {
        existing.visitedDelta += delta;
      }
      entries.set(key, existing);
    }

    for (const [field, rawTimestamp] of Object.entries(metaHash || {})) {
      if (!field.startsWith('t:')) {
        continue;
      }
      const keyParts = field.slice(2).split('\0');
      if (keyParts.length !== 2) {
        continue;
      }
      let pathname: string;
      try {
        pathname = decodeURIComponent(keyParts[1]);
      } catch {
        continue;
      }
      const fullKey = `${keyParts[0]}\0${pathname}`;
      const existing = entries.get(fullKey) || {
        pathname,
        viewerDelta: 0,
        visitedDelta: 0,
      };
      existing.lastVisitedTime = rawTimestamp;
      entries.set(fullKey, existing);
    }

    for (const entry of entries.values()) {
      const current = totals.get(entry.pathname) || {
        viewer: 0,
        visited: 0,
        lastVisitedTime: null,
      };
      current.viewer += entry.viewerDelta;
      current.visited += entry.visitedDelta;
      if (entry.lastVisitedTime) {
        const candidate = new Date(entry.lastVisitedTime);
        if (
          !Number.isNaN(candidate.getTime()) &&
          (!current.lastVisitedTime || candidate.getTime() > current.lastVisitedTime.getTime())
        ) {
          current.lastVisitedTime = candidate;
        }
      }
      totals.set(entry.pathname, current);
    }
    return totals;
  }

  private parsePathDeltaField(
    field: string,
  ): { kind: 'v' | 'u'; visitOnly: boolean; date: string; pathname: string } | null {
    let visitOnly = false;
    let body = field || '';
    if (body.startsWith('w') && body.length > 3) {
      visitOnly = true;
      body = body.slice(1);
    }
    if (!body || (body[0] !== 'v' && body[0] !== 'u') || body[1] !== ':') {
      return null;
    }
    const rest = body.slice(2);
    const sep = rest.indexOf('\0');
    if (sep <= 0) {
      return null;
    }
    const date = rest.slice(0, sep);
    const encodedPath = rest.slice(sep + 1);
    try {
      return {
        kind: body[0] as 'v' | 'u',
        visitOnly,
        date,
        pathname: decodeURIComponent(encodedPath),
      };
    } catch {
      return null;
    }
  }

  async recordPageview(isNew: boolean, pathname: string, isNewByPath: boolean) {
    const isNewVisitor = isTrue(isNew);
    const isNewVisitorByPath = isTrue(isNewByPath);
    const normalizedPath = String(pathname || '/');
    const today = dayjs().format('YYYY-MM-DD');
    const nowIso = new Date().toISOString();
    const encodedPath = encodeURIComponent(normalizedPath);
    const fieldKey = `${today}\0${encodedPath}`;

    const results = await this.cacheProvider.applyHashBatch([
      { type: 'hincrby', key: VIEWER_SITE_DELTA_KEY, field: 'viewer', increment: 1 },
      {
        type: 'hincrby',
        key: VIEWER_SITE_DELTA_KEY,
        field: 'visited',
        increment: isNewVisitor ? 1 : 0,
      },
      { type: 'hincrby', key: VIEWER_PATH_DELTA_KEY, field: `v:${fieldKey}`, increment: 1 },
      {
        type: 'hincrby',
        key: VIEWER_PATH_DELTA_KEY,
        field: `u:${fieldKey}`,
        increment: isNewVisitorByPath ? 1 : 0,
      },
      { type: 'hset', key: VIEWER_PATH_META_KEY, field: `t:${fieldKey}`, value: nowIso },
    ]);

    const bufferedViewer = Number(results[0] || 0);
    const bufferedVisited = Number(results[1] || 0);
    const base = await this.getSiteBaseTotals();
    return {
      viewer: base.viewer + bufferedViewer,
      visited: base.visited + bufferedVisited,
    };
  }

  async flushAll(reason = 'manual'): Promise<void> {
    if (this.flushAllPromise) {
      await this.flushAllPromise;
      return;
    }
    this.flushAllPromise = this.doFlushAll(reason).finally(() => {
      this.flushAllPromise = null;
    });
    await this.flushAllPromise;
  }

  private async doFlushAll(reason: string): Promise<void> {
    await this.flushViewers(reason);
    if (this.commentProvider) {
      await this.commentProvider.flushBufferedLikes();
    }
  }

  async flushViewers(reason = 'manual'): Promise<void> {
    if (this.flushViewersPromise) {
      await this.flushViewersPromise;
      return;
    }
    this.flushViewersPromise = this.doFlushViewers(reason).finally(() => {
      this.flushViewersPromise = null;
    });
    await this.flushViewersPromise;
  }

  private async doFlushViewers(reason: string): Promise<void> {
    const [siteDelta, pathDelta, pathMeta] = await this.cacheProvider.hpopMany([
      VIEWER_SITE_DELTA_KEY,
      VIEWER_PATH_DELTA_KEY,
      VIEWER_PATH_META_KEY,
    ]);

    const siteViewerDelta = Math.max(0, Math.trunc(Number(siteDelta?.viewer || 0)));
    const siteVisitedDelta = Math.max(0, Math.trunc(Number(siteDelta?.visited || 0)));
    const groupedPaths = new Map<
      string,
      {
        date: string;
        pathname: string;
        viewerDelta: number;
        visitedDelta: number;
        visitOnlyViewerDelta: number;
        visitOnlyVisitedDelta: number;
        lastVisitedTime?: string;
      }
    >();

    for (const [field, rawValue] of Object.entries(pathDelta || {})) {
      const parsed = this.parsePathDeltaField(field);
      if (!parsed) {
        continue;
      }
      const key = `${parsed.date}\0${parsed.pathname}`;
      const existing = groupedPaths.get(key) || {
        date: parsed.date,
        pathname: parsed.pathname,
        viewerDelta: 0,
        visitedDelta: 0,
        visitOnlyViewerDelta: 0,
        visitOnlyVisitedDelta: 0,
      };
      const delta = Math.max(0, Math.trunc(Number(rawValue || 0)));
      if (parsed.visitOnly) {
        if (parsed.kind === 'v') {
          existing.visitOnlyViewerDelta += delta;
        } else {
          existing.visitOnlyVisitedDelta += delta;
        }
      } else if (parsed.kind === 'v') {
        existing.viewerDelta += delta;
      } else {
        existing.visitedDelta += delta;
      }
      groupedPaths.set(key, existing);
    }

    for (const [field, rawTimestamp] of Object.entries(pathMeta || {})) {
      if (!field.startsWith('t:')) {
        continue;
      }
      const sep = field.indexOf('\0', 2);
      if (sep <= 2) {
        continue;
      }
      const date = field.slice(2, sep);
      let pathname: string;
      try {
        pathname = decodeURIComponent(field.slice(sep + 1));
      } catch {
        continue;
      }
      const key = `${date}\0${pathname}`;
      const existing = groupedPaths.get(key) || {
        date,
        pathname,
        viewerDelta: 0,
        visitedDelta: 0,
        visitOnlyViewerDelta: 0,
        visitOnlyVisitedDelta: 0,
      };
      existing.lastVisitedTime = rawTimestamp;
      groupedPaths.set(key, existing);
    }

    const activePaths = [...groupedPaths.values()].filter(
      (entry) =>
        entry.viewerDelta > 0 ||
        entry.visitedDelta > 0 ||
        entry.visitOnlyViewerDelta > 0 ||
        entry.visitOnlyVisitedDelta > 0,
    );

    if (siteViewerDelta === 0 && siteVisitedDelta === 0 && activePaths.length === 0) {
      return;
    }

    let remainingSiteViewerDelta = siteViewerDelta;
    let remainingSiteVisitedDelta = siteVisitedDelta;
    const failedPathOps: Array<
      | { type: 'hincrby'; key: string; field: string; increment: number }
      | { type: 'hset'; key: string; field: string; value: string | number }
    > = [];
    const entryProgress = activePaths.map((entry) => ({
      entry,
      articleDone:
        !/^\/post\/.+/.test(entry.pathname) ||
        (entry.viewerDelta === 0 && entry.visitedDelta === 0),
      visitDone: false,
    }));

    const pushPendingEntryOps = (
      item: (typeof entryProgress)[number],
    ) => {
      const { entry } = item;
      const encoded = encodeURIComponent(entry.pathname);
      const fieldKey = `${entry.date}\0${encoded}`;
      if (!item.articleDone) {
        if (entry.viewerDelta > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `v:${fieldKey}`,
            increment: entry.viewerDelta,
          });
        }
        if (entry.visitedDelta > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `u:${fieldKey}`,
            increment: entry.visitedDelta,
          });
        }
        if (entry.visitOnlyViewerDelta > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `wv:${fieldKey}`,
            increment: entry.visitOnlyViewerDelta,
          });
        }
        if (entry.visitOnlyVisitedDelta > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `wu:${fieldKey}`,
            increment: entry.visitOnlyVisitedDelta,
          });
        }
      } else if (!item.visitDone) {
        const pendingVisitViewer = entry.viewerDelta + entry.visitOnlyViewerDelta;
        const pendingVisitVisited = entry.visitedDelta + entry.visitOnlyVisitedDelta;
        if (pendingVisitViewer > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `wv:${fieldKey}`,
            increment: pendingVisitViewer,
          });
        }
        if (pendingVisitVisited > 0) {
          failedPathOps.push({
            type: 'hincrby',
            key: VIEWER_PATH_DELTA_KEY,
            field: `wu:${fieldKey}`,
            increment: pendingVisitVisited,
          });
        }
      }
      if (entry.lastVisitedTime) {
        failedPathOps.push({
          type: 'hset',
          key: VIEWER_PATH_META_KEY,
          field: `t:${fieldKey}`,
          value: entry.lastVisitedTime,
        });
      }
    };

    try {
      if (siteViewerDelta > 0 || siteVisitedDelta > 0) {
        const totals = await this.metaProvider.incrementMetaViewerBatch(
          siteViewerDelta,
          siteVisitedDelta,
        );
        remainingSiteViewerDelta = 0;
        remainingSiteVisitedDelta = 0;
        this.cachedSiteBase = {
          viewer: totals.viewer,
          visited: totals.visited,
          expiresAt: Date.now() + VIEWER_FLUSH_INTERVAL_MS,
        };
        await this.viewerProvider.createOrUpdate({
          date: dayjs().format('YYYY-MM-DD'),
          viewer: totals.viewer,
          visited: totals.visited,
        });
      }

      for (const item of entryProgress) {
        const { entry } = item;
        try {
          if (!item.articleDone) {
            await this.articleProvider.updateViewerByPathname(
              entry.pathname.slice('/post/'.length),
              entry.visitedDelta > 0,
              entry.viewerDelta,
              entry.visitedDelta,
              entry.lastVisitedTime,
              true,
            );
            item.articleDone = true;
          }
          if (!item.visitDone) {
            const totalVisitViewer = entry.viewerDelta + entry.visitOnlyViewerDelta;
            const totalVisitVisited = entry.visitedDelta + entry.visitOnlyVisitedDelta;
            await this.visitProvider.addBatch({
              pathname: entry.pathname,
              viewerDelta: totalVisitViewer,
              visitedDelta: totalVisitVisited,
              date: entry.date,
              lastVisitedTime: entry.lastVisitedTime,
            });
            item.visitDone = true;
          }
        } catch (pathError) {
          this.logger.error(
            `Failed to flush viewer deltas for ${entry.pathname} (${reason}): ${pathError?.message || pathError}`,
          );
          if (!item.articleDone || !item.visitDone) {
            pushPendingEntryOps(item);
          }
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to flush buffered viewer stats (${reason}): ${error?.message || error}`,
      );
      if (remainingSiteViewerDelta > 0) {
        failedPathOps.push({
          type: 'hincrby',
          key: VIEWER_SITE_DELTA_KEY,
          field: 'viewer',
          increment: remainingSiteViewerDelta,
        });
      }
      if (remainingSiteVisitedDelta > 0) {
        failedPathOps.push({
          type: 'hincrby',
          key: VIEWER_SITE_DELTA_KEY,
          field: 'visited',
          increment: remainingSiteVisitedDelta,
        });
      }
      for (const item of entryProgress) {
        if (!item.articleDone || !item.visitDone) {
          pushPendingEntryOps(item);
        }
      }
    }

    if (failedPathOps.length > 0) {
      // Restore un-flushed deltas back to the buffer so transient DB errors do not drop views.
      await this.cacheProvider.applyHashBatch(failedPathOps).catch((requeueErr) => {
        this.logger.error(
          `Failed to requeue unflushed viewer deltas: ${requeueErr?.message || requeueErr}`,
        );
      });
    }

    // Invalidate public:meta and any succeeded article keys (plus id/pathname aliases) even on partial failures.
    const siteFlushed =
      (siteViewerDelta > 0 || siteVisitedDelta > 0) &&
      remainingSiteViewerDelta === 0 &&
      remainingSiteVisitedDelta === 0;
    if (this.publicDataCacheProvider) {
      const flushedArticleKeys = new Set<string>();
      for (const item of entryProgress) {
        if (
          !item.articleDone ||
          !item.entry.pathname.startsWith('/post/') ||
          (item.entry.viewerDelta === 0 &&
            item.entry.visitedDelta === 0 &&
            item.entry.visitOnlyViewerDelta === 0 &&
            item.entry.visitOnlyVisitedDelta === 0)
        ) {
          continue;
        }
        const rawKey = item.entry.pathname.slice('/post/'.length).trim();
        if (!rawKey) {
          continue;
        }
        flushedArticleKeys.add(rawKey);
        if (typeof (this.articleProvider as any)?.getByIdOrPathname === 'function') {
          try {
            const resolved = await (this.articleProvider as any).getByIdOrPathname(rawKey, 'list');
            if (resolved?.id !== undefined && resolved?.id !== null) {
              flushedArticleKeys.add(String(resolved.id));
            }
            const resolvedPathname = String(resolved?.pathname || '').trim();
            if (resolvedPathname) {
              flushedArticleKeys.add(resolvedPathname);
            }
          } catch {
            // Best-effort alias lookup; rawKey is still invalidated.
          }
        }
      }
      if (siteFlushed || flushedArticleKeys.size > 0) {
        await this.publicDataCacheProvider
          .clearViewerData(Array.from(flushedArticleKeys))
          .catch(() => undefined);
      }
    }
  }
}
