import {
  SEARCH_DEFAULT_DIMENSIONS,
  type SearchChunkStats,
  type SearchReindexStatus,
  type SearchSetting,
} from 'src/types/search.dto';

export const EMBEDDING_BACKFILL_BATCH_SIZE = 16;
export const EMBEDDING_QUEUE_DEBOUNCE_MS = 1200;
export const EMBEDDING_MAX_ROUNDS_PER_PASS = 500;
export const EMBEDDING_CONTINUATION_DELAY_MS = 500;
export const EMBEDDING_BACKFILL_RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000] as const;
export const EMBEDDING_BACKFILL_MAX_RETRIES = 5;

export interface PendingEmbeddingChunkRow {
  id: number;
  content_hash: string;
  title: string;
  heading: string | null;
  category: string | null;
  tags: string[];
  content_plain: string;
}

export type BackfillNextAction =
  | { action: 'continue'; delayMs: number; nextRetryCount: number; invalidateCache: boolean }
  | { action: 'retry'; delayMs: number; nextRetryCount: number; invalidateCache: boolean }
  | { action: 'exhausted'; nextRetryCount: number; invalidateCache: boolean }
  | { action: 'idle'; nextRetryCount: number; invalidateCache: boolean };

export function buildEmbeddingInputText(row: {
  title: string;
  heading: string | null;
  category: string | null;
  tags: string[];
  content_plain: string;
}): string {
  return [
    row.title,
    row.heading || '',
    row.category || '',
    Array.isArray(row.tags) ? row.tags.join(' ') : '',
    row.content_plain || '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function groupPendingChunksByContentHash<T extends PendingEmbeddingChunkRow>(
  pending: ReadonlyArray<T>,
) {
  const hashToRow = new Map<string, T>();
  const rowsByHash = new Map<string, T[]>();

  for (const row of pending) {
    const list = rowsByHash.get(row.content_hash) || [];
    list.push(row);
    rowsByHash.set(row.content_hash, list);
    if (!hashToRow.has(row.content_hash)) {
      hashToRow.set(row.content_hash, row);
    }
  }

  return { hashToRow, rowsByHash };
}

export function assembleEmbeddingChunkUpdates<T extends PendingEmbeddingChunkRow>(
  rowsByHash: ReadonlyMap<string, ReadonlyArray<T>>,
  reusableVectors: ReadonlyMap<string, number[] | string>,
  embeddingProfile?: string,
) {
  const updates: Array<{
    id: number;
    contentHash: string;
    vector: number[] | string;
    profile?: string;
  }> = [];

  for (const [hash, rows] of rowsByHash.entries()) {
    const vec = reusableVectors.get(hash);
    if (!vec) continue;
    for (const row of rows) {
      updates.push({
        id: row.id,
        contentHash: row.content_hash,
        vector: vec,
        profile: embeddingProfile,
      });
    }
  }

  return updates;
}

export function decideNextBackfillAction(params: {
  totalUpdated: number;
  remaining: number;
  hadError: boolean;
  trackReindexProgress?: boolean;
  destroyed: boolean;
  retryCount: number;
}): BackfillNextAction {
  let nextRetryCount = params.retryCount;
  let invalidateCache = false;

  if (params.totalUpdated > 0) {
    nextRetryCount = 0;
    invalidateCache = true;
  } else if (params.remaining === 0 && !params.hadError) {
    nextRetryCount = 0;
  }

  if (params.remaining > 0 && params.totalUpdated > 0 && !params.trackReindexProgress) {
    return {
      action: 'continue',
      delayMs: EMBEDDING_CONTINUATION_DELAY_MS,
      nextRetryCount,
      invalidateCache,
    };
  }

  if (
    params.hadError &&
    params.totalUpdated === 0 &&
    params.remaining > 0 &&
    !params.trackReindexProgress &&
    !params.destroyed
  ) {
    if (nextRetryCount < EMBEDDING_BACKFILL_MAX_RETRIES) {
      const delayMs =
        EMBEDDING_BACKFILL_RETRY_DELAYS_MS[
          Math.min(nextRetryCount, EMBEDDING_BACKFILL_RETRY_DELAYS_MS.length - 1)
        ];
      return {
        action: 'retry',
        delayMs,
        nextRetryCount: nextRetryCount + 1,
        invalidateCache,
      };
    }
    return {
      action: 'exhausted',
      nextRetryCount,
      invalidateCache,
    };
  }

  return {
    action: 'idle',
    nextRetryCount,
    invalidateCache,
  };
}

export function buildReindexSnapshotFromStats(
  state: SearchReindexStatus,
  stats: SearchChunkStats,
  setting: SearchSetting,
): SearchReindexStatus {
  return {
    ...state,
    totalChunks: stats.totalChunks,
    publicChunks: stats.publicChunks,
    adminChunks: stats.adminChunks,
    embeddedChunks: stats.embeddedChunks,
    pendingChunks: stats.pendingEmbeddingChunks,
    dimensions: stats.vectorDimensions || setting.dimensions || SEARCH_DEFAULT_DIMENSIONS,
    pgvectorAvailable: stats.pgvectorAvailable,
    semanticEnabled: Boolean(setting.semanticEnabled),
  };
}

export function buildSearchStatusPayload(reindex: SearchReindexStatus): SearchReindexStatus & {
  stats: SearchChunkStats;
  reindex: SearchReindexStatus;
} {
  return {
    ...reindex,
    stats: {
      pgvectorAvailable: reindex.pgvectorAvailable,
      vectorDimensions: reindex.dimensions,
      totalChunks: reindex.totalChunks,
      publicChunks: reindex.publicChunks,
      adminChunks: reindex.adminChunks,
      embeddedChunks: reindex.embeddedChunks,
      pendingEmbeddingChunks: reindex.pendingChunks,
    },
    reindex,
  };
}
