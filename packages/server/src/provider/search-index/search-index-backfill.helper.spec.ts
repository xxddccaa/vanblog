import { defaultSearchSetting } from 'src/types/search.dto';
import {
  EMBEDDING_BACKFILL_MAX_RETRIES,
  EMBEDDING_BACKFILL_RETRY_DELAYS_MS,
  EMBEDDING_CONTINUATION_DELAY_MS,
  assembleEmbeddingChunkUpdates,
  buildEmbeddingInputText,
  buildReindexSnapshotFromStats,
  buildSearchStatusPayload,
  decideNextBackfillAction,
  groupPendingChunksByContentHash,
} from './search-index-backfill.helper';
import { createInitialReindexState } from './search-index-scoring.helper';

describe('search-index-backfill.helper', () => {
  it('builds input text, groups pending chunks by content hash, and assembles updates', () => {
    const rows = [
      { id: 1, content_hash: 'h1', title: 'T', heading: 'H', category: 'C', tags: ['a', 'b'], content_plain: 'Body' },
      { id: 2, content_hash: 'h1', title: 'T', heading: 'H', category: 'C', tags: ['a', 'b'], content_plain: 'Body' },
      { id: 3, content_hash: 'h2', title: 'T2', heading: null, category: null, tags: [], content_plain: 'Body2' },
    ];
    expect(buildEmbeddingInputText(rows[0])).toBe('T\nH\nC\na b\nBody');
    const { hashToRow, rowsByHash } = groupPendingChunksByContentHash(rows);
    expect([...hashToRow.keys()]).toEqual(['h1', 'h2']);
    expect(rowsByHash.get('h1')).toHaveLength(2);

    const updates = assembleEmbeddingChunkUpdates(
      rowsByHash,
      new Map([['h1', [0.1, 0.2]]]),
      'profile-1',
    );
    expect(updates).toEqual([
      { id: 1, contentHash: 'h1', vector: [0.1, 0.2], profile: 'profile-1' },
      { id: 2, contentHash: 'h1', vector: [0.1, 0.2], profile: 'profile-1' },
    ]);
  });

  it('computes continuation, exponential backoff retry, exhaustion, and reset decisions', () => {
    expect(
      decideNextBackfillAction({
        totalUpdated: 4,
        remaining: 10,
        hadError: false,
        destroyed: false,
        retryCount: 3,
      }),
    ).toEqual({
      action: 'continue',
      delayMs: EMBEDDING_CONTINUATION_DELAY_MS,
      nextRetryCount: 0,
      invalidateCache: true,
    });

    expect(
      decideNextBackfillAction({
        totalUpdated: 0,
        remaining: 5,
        hadError: true,
        destroyed: false,
        retryCount: 0,
      }),
    ).toEqual({
      action: 'retry',
      delayMs: EMBEDDING_BACKFILL_RETRY_DELAYS_MS[0],
      nextRetryCount: 1,
      invalidateCache: false,
    });

    expect(
      decideNextBackfillAction({
        totalUpdated: 0,
        remaining: 5,
        hadError: true,
        destroyed: false,
        retryCount: EMBEDDING_BACKFILL_MAX_RETRIES - 1,
      }),
    ).toEqual({
      action: 'retry',
      delayMs: EMBEDDING_BACKFILL_RETRY_DELAYS_MS[EMBEDDING_BACKFILL_RETRY_DELAYS_MS.length - 1],
      nextRetryCount: EMBEDDING_BACKFILL_MAX_RETRIES,
      invalidateCache: false,
    });

    expect(
      decideNextBackfillAction({
        totalUpdated: 0,
        remaining: 5,
        hadError: true,
        destroyed: false,
        retryCount: EMBEDDING_BACKFILL_MAX_RETRIES,
      }),
    ).toEqual({
      action: 'exhausted',
      nextRetryCount: EMBEDDING_BACKFILL_MAX_RETRIES,
      invalidateCache: false,
    });

    expect(
      decideNextBackfillAction({
        totalUpdated: 0,
        remaining: 5,
        hadError: true,
        destroyed: true,
        retryCount: 0,
      }),
    ).toEqual({
      action: 'idle',
      nextRetryCount: 0,
      invalidateCache: false,
    });

    expect(
      decideNextBackfillAction({
        totalUpdated: 0,
        remaining: 0,
        hadError: false,
        destroyed: false,
        retryCount: 2,
      }),
    ).toEqual({
      action: 'idle',
      nextRetryCount: 0,
      invalidateCache: false,
    });
  });

  it('builds reindex snapshot and status payloads from stats', () => {
    const state = buildReindexSnapshotFromStats(
      createInitialReindexState(),
      {
        pgvectorAvailable: true,
        vectorDimensions: 512,
        totalChunks: 10,
        publicChunks: 6,
        adminChunks: 4,
        embeddedChunks: 8,
        pendingEmbeddingChunks: 2,
      },
      { ...defaultSearchSetting, semanticEnabled: true },
    );
    const payload = buildSearchStatusPayload(state);
    expect(payload.stats.pendingEmbeddingChunks).toBe(2);
    expect(payload.stats.vectorDimensions).toBe(512);
    expect(payload.semanticEnabled).toBe(true);
  });
});
