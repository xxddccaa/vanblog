import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import axios from 'axios';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import {
  SEARCH_DEFAULT_DIMENSIONS,
  SEARCH_DEFAULT_MODEL,
  SearchEmbeddingTestResult,
  SearchSetting,
} from 'src/types/search.dto';
import {
  getSafeOutboundAxiosConfig,
  normalizeAiRequestBaseUrl,
} from 'src/utils/aiRequestUrl';

const EMBEDDING_BATCH_SIZE = 16;
const EMBEDDING_MAX_INPUT_CHARS = 6000;
const QUERY_EMBEDDING_TIMEOUT_MS = 1500;
const QUERY_EMBEDDING_CACHE_TTL_SECONDS = 86_400;
const INDEX_EMBEDDING_TIMEOUT_MS = 15_000;
const TEST_CONNECTION_TIMEOUT_MS = 10_000;
const QUERY_EMBED_FAILURE_THRESHOLD = 3;
const QUERY_EMBED_CIRCUIT_OPEN_MS = 30_000;
const QUERY_CIRCUIT_MAX_ENTRIES = 64;

interface QueryCircuitState {
  consecutiveFailures: number;
  openUntilMs: number;
}

export const QUERY_VECTOR_CACHE_PREFIX = 'search:public:qvec:';

export function buildEmbeddingProfile(setting: SearchSetting): string | null {
  const baseUrl = String(setting?.baseUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
  const model = String(setting?.model || '').trim();
  const dimensions = Number(setting?.dimensions || SEARCH_DEFAULT_DIMENSIONS);
  if (!baseUrl || !model) {
    return null;
  }
  return `${baseUrl}|${model}|${dimensions}`;
}

export function buildQueryVectorCacheKey(query: string, setting: SearchSetting): string {
  const normalizedQuery = String(query || '')
    .trim()
    .replace(/\s+/g, ' ');
  const profile =
    buildEmbeddingProfile(setting) ||
    `${String(setting?.model || SEARCH_DEFAULT_MODEL).trim()}|${Number(setting?.dimensions || SEARCH_DEFAULT_DIMENSIONS)}`;
  const digest = createHash('sha256')
    .update(`${profile}\0${normalizedQuery}`)
    .digest('hex')
    .slice(0, 32);
  return `${QUERY_VECTOR_CACHE_PREFIX}${digest}`;
}

export interface EmbedTextsOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  useCache?: boolean;
}

@Injectable()
export class SearchEmbeddingService {
  private readonly logger = new Logger(SearchEmbeddingService.name);
  private readonly queryCircuitStates = new Map<string, QueryCircuitState>();

  constructor(@Optional() private readonly cacheProvider?: CacheProvider) {}

  private buildCircuitKey(setting: SearchSetting): string {
    const profile =
      buildEmbeddingProfile(setting) ||
      `${String(setting?.baseUrl || '').trim().replace(/\/+$/, '').toLowerCase()}|${String(setting?.model || SEARCH_DEFAULT_MODEL).trim()}|${Number(setting?.dimensions || SEARCH_DEFAULT_DIMENSIONS)}`;
    // Hash the API key so rotating credentials on the same endpoint isolates breaker state without retaining secrets.
    const keyDigest = createHash('sha256')
      .update(String(setting?.apiKey || '').trim())
      .digest('hex')
      .slice(0, 12);
    return `${profile}|${keyDigest}`;
  }

  private isCircuitOpen(circuitKey: string, nowMs: number): boolean {
    const state = this.queryCircuitStates.get(circuitKey);
    return Boolean(state && state.openUntilMs > nowMs);
  }

  private recordCircuitFailure(circuitKey: string, nowMs: number): void {
    const previous = this.queryCircuitStates.get(circuitKey);
    const consecutiveFailures = (previous?.consecutiveFailures || 0) + 1;
    const openUntilMs =
      consecutiveFailures >= QUERY_EMBED_FAILURE_THRESHOLD
        ? nowMs + QUERY_EMBED_CIRCUIT_OPEN_MS
        : 0;
    this.queryCircuitStates.set(circuitKey, { consecutiveFailures, openUntilMs });
    if (this.queryCircuitStates.size > QUERY_CIRCUIT_MAX_ENTRIES) {
      for (const [key, entry] of this.queryCircuitStates.entries()) {
        if (key !== circuitKey && entry.openUntilMs <= nowMs) {
          this.queryCircuitStates.delete(key);
        }
      }
    }
    if (openUntilMs > 0) {
      this.logger.warn(
        `Query embedding circuit opened for ${QUERY_EMBED_CIRCUIT_OPEN_MS}ms after ${consecutiveFailures} consecutive failures`,
      );
    }
  }

  private normalizeQuery(text: string): string {
    return String(text || '')
      .trim()
      .replace(/\s+/g, ' ');
  }

  private truncateInput(text: string): string {
    const normalized = String(text || '').trim();
    if (!normalized) {
      return '';
    }
    return normalized.length > EMBEDDING_MAX_INPUT_CHARS
      ? normalized.slice(0, EMBEDDING_MAX_INPUT_CHARS)
      : normalized;
  }

  private buildQueryCacheKey(query: string, setting: SearchSetting): string {
    return buildQueryVectorCacheKey(query, setting);
  }

  private isValidEmbeddingVector(vector: unknown): vector is number[] {
    return (
      Array.isArray(vector) &&
      vector.length > 0 &&
      vector.every((item) => typeof item === 'number' && Number.isFinite(item))
    );
  }

  private extractAxiosErrorMessage(error: unknown): string {
    const responseData = axios.isAxiosError(error)
      ? error.response?.data
      : (error as any)?.response?.data;
    if (typeof responseData === 'string' && responseData.trim()) {
      return responseData.trim();
    }
    if (typeof responseData?.error?.message === 'string' && responseData.error.message.trim()) {
      return responseData.error.message.trim();
    }
    if (typeof responseData?.message === 'string' && responseData.message.trim()) {
      return responseData.message.trim();
    }
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return 'Unknown embedding error';
  }

  private async requestEmbeddingBatch(
    inputs: string[],
    setting: SearchSetting,
    timeoutMs: number,
    externalSignal?: AbortSignal,
  ): Promise<number[][]> {
    const normalizedBaseUrl = normalizeAiRequestBaseUrl(setting.baseUrl);
    const apiKey = String(setting.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('Embedding API key is missing');
    }
    const model = String(setting.model || SEARCH_DEFAULT_MODEL).trim() || SEARCH_DEFAULT_MODEL;
    const expectedDimensions = Number(setting.dimensions || SEARCH_DEFAULT_DIMENSIONS);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const safeConfig = getSafeOutboundAxiosConfig(normalizedBaseUrl);
      const response = await axios.post(
        `${normalizedBaseUrl}/embeddings`,
        {
          model,
          input: inputs,
          dimensions: expectedDimensions,
          encoding_format: 'float',
        },
        {
          ...safeConfig,
          timeout: timeoutMs,
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
        },
      );

      const rawItems = response?.data?.data;
      if (!Array.isArray(rawItems) || rawItems.length !== inputs.length) {
        throw new Error(
          `Embedding response count mismatch: expected ${inputs.length}, got ${Array.isArray(rawItems) ? rawItems.length : 'invalid'}`,
        );
      }

      const orderedVectors: number[][] = new Array(inputs.length);
      for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        const targetIndex =
          typeof item?.index === 'number' &&
          Number.isInteger(item.index) &&
          item.index >= 0 &&
          item.index < inputs.length
            ? item.index
            : i;
        const vector = item?.embedding;
        if (!this.isValidEmbeddingVector(vector)) {
          throw new Error(`Invalid embedding vector at index ${targetIndex}`);
        }
        if (vector.length !== expectedDimensions) {
          throw new Error(
            `Embedding dimension mismatch: expected ${expectedDimensions}, got ${vector.length}`,
          );
        }
        orderedVectors[targetIndex] = vector;
      }

      if (orderedVectors.some((vec) => !this.isValidEmbeddingVector(vec))) {
        throw new Error('Embedding response is missing one or more vectors');
      }

      return orderedVectors;
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  async embedTexts(
    texts: string[],
    setting: SearchSetting,
    options: EmbedTextsOptions = {},
  ): Promise<number[][]> {
    if (!Array.isArray(texts) || texts.length === 0) {
      return [];
    }

    const sanitizedInputs = texts.map((item) => this.truncateInput(item));
    if (sanitizedInputs.some((item) => !item)) {
      throw new Error('Embedding input text must not be empty');
    }

    const timeoutMs = Math.max(200, Math.trunc(options.timeoutMs ?? INDEX_EMBEDDING_TIMEOUT_MS));
    const vectors: number[][] = [];

    for (let offset = 0; offset < sanitizedInputs.length; offset += EMBEDDING_BATCH_SIZE) {
      const batch = sanitizedInputs.slice(offset, offset + EMBEDDING_BATCH_SIZE);
      const batchVectors = await this.requestEmbeddingBatch(
        batch,
        setting,
        timeoutMs,
        options.signal,
      );
      vectors.push(...batchVectors);
    }

    return vectors;
  }

  /**
   * Computes or fetches a cached query embedding with a strict timeout so slow or
   * unreachable upstream providers degrade silently to keyword search.
   */
  async embedQuery(
    query: string,
    setting: SearchSetting,
    options: EmbedTextsOptions = {},
  ): Promise<{ vector: number[] | null; cached: boolean; degraded: boolean }> {
    const normalizedQuery = this.normalizeQuery(query);
    if (!normalizedQuery || !setting?.baseUrl || !setting?.apiKey) {
      return { vector: null, cached: false, degraded: false };
    }

    const useCache = options.useCache !== false && Boolean(this.cacheProvider);
    const cacheKey = useCache ? this.buildQueryCacheKey(normalizedQuery, setting) : null;
    const expectedDimensions = Number(setting.dimensions || SEARCH_DEFAULT_DIMENSIONS);
    if (cacheKey && this.cacheProvider) {
      try {
        const cached = await this.cacheProvider.get(cacheKey);
        if (this.isValidEmbeddingVector(cached) && cached.length === expectedDimensions) {
          return { vector: cached, cached: true, degraded: false };
        }
      } catch (error) {
        this.logger.warn(`Failed to read cached query vector: ${this.extractAxiosErrorMessage(error)}`);
      }
    }

    const circuitKey = this.buildCircuitKey(setting);
    if (this.isCircuitOpen(circuitKey, Date.now())) {
      return { vector: null, cached: false, degraded: true };
    }

    try {
      const timeoutMs = Math.max(200, Math.trunc(options.timeoutMs ?? QUERY_EMBEDDING_TIMEOUT_MS));
      const [vector] = await this.embedTexts([normalizedQuery], setting, {
        timeoutMs,
        signal: options.signal,
      });
      this.queryCircuitStates.delete(circuitKey);
      if (cacheKey && this.cacheProvider) {
        try {
          await this.cacheProvider.set(cacheKey, vector, QUERY_EMBEDDING_CACHE_TTL_SECONDS);
        } catch (error) {
          this.logger.warn(`Failed to cache query vector: ${this.extractAxiosErrorMessage(error)}`);
        }
      }
      return { vector, cached: false, degraded: false };
    } catch (error) {
      if (!options.signal?.aborted) {
        this.recordCircuitFailure(circuitKey, Date.now());
      }
      this.logger.warn(
        `Query embedding degraded to keyword search: ${this.extractAxiosErrorMessage(error)}`,
      );
      return { vector: null, cached: false, degraded: true };
    }
  }

  async testConnection(
    setting: SearchSetting,
    pgvectorAvailable = false,
  ): Promise<SearchEmbeddingTestResult> {
    const model = String(setting.model || SEARCH_DEFAULT_MODEL).trim() || SEARCH_DEFAULT_MODEL;
    const expectedDimensions = Number(setting.dimensions || SEARCH_DEFAULT_DIMENSIONS);
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TEST_CONNECTION_TIMEOUT_MS);

    try {
      const normalizedBaseUrl = normalizeAiRequestBaseUrl(setting.baseUrl);
      const apiKey = String(setting.apiKey || '').trim();
      if (!apiKey) {
        throw new Error('Embedding API key is missing');
      }

      const safeConfig = getSafeOutboundAxiosConfig(normalizedBaseUrl);
      const response = await axios.post(
        `${normalizedBaseUrl}/embeddings`,
        {
          model,
          input: ['vanblog search probe'],
          dimensions: expectedDimensions,
          encoding_format: 'float',
        },
        {
          ...safeConfig,
          timeout: TEST_CONNECTION_TIMEOUT_MS,
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
        },
      );

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const vector = response?.data?.data?.[0]?.embedding;
      if (!this.isValidEmbeddingVector(vector)) {
        return {
          ok: false,
          model,
          dimensions: 0,
          expectedDimensions,
          dimensionMismatch: true,
          latencyMs,
          pgvectorAvailable,
          message: 'Embedding endpoint returned an invalid vector payload',
        };
      }

      const actualDimensions = vector.length;
      const dimensionMismatch = actualDimensions !== expectedDimensions;
      return {
        ok: !dimensionMismatch,
        model,
        dimensions: actualDimensions,
        expectedDimensions,
        dimensionMismatch,
        latencyMs,
        pgvectorAvailable,
        message: dimensionMismatch
          ? `Dimension mismatch: configured ${expectedDimensions}, upstream returned ${actualDimensions}`
          : 'Embedding connection succeeded',
      };
    } catch (error) {
      return {
        ok: false,
        model,
        dimensions: 0,
        expectedDimensions,
        dimensionMismatch: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
        pgvectorAvailable,
        message: this.extractAxiosErrorMessage(error),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
