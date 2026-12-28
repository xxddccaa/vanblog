import { useCallback, useEffect, useRef } from 'react';

export type EditorContentFormat = 'markdown' | 'html';

export interface CachedDraftEntry {
  content: string;
  contentFormat: EditorContentFormat;
  time: number;
}

export interface ServerDraftSnapshot {
  content?: string;
  contentFormat?: string;
  updatedAt?: string | Date | number | null;
}

export interface UseEditorDraftCacheOptions {
  cacheKey: string;
  enabled: boolean;
  supportsHtmlFormat: boolean;
  normalizeContentFormat: (fmt?: string) => EditorContentFormat;
  debounceMs?: number;
}

export interface UseEditorDraftCacheResult {
  resolveCachedDraft: (serverData?: ServerDraftSnapshot | null) => CachedDraftEntry | null;
  scheduleDraftCache: (content: string, contentFormat: EditorContentFormat) => void;
  persistDraftCacheNow: (
    content: string,
    contentFormat: EditorContentFormat,
    overrideKey?: string,
  ) => void;
  flushDraftCache: () => void;
  clearDraftCache: () => void;
  invalidateDraftCacheKey: (key: string) => void;
}

interface PendingDraftWrite {
  key: string;
  content: string;
  contentFormat: EditorContentFormat;
  supportsHtmlFormat: boolean;
}

const DEFAULT_DRAFT_CACHE_DEBOUNCE_MS = 500;

function safeRemoveStorageItem(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch (err) {
    console.warn('[EditorDraftCache] Failed to remove cache entry:', err);
  }
}

function safeWriteStorageItem(key: string, payload: Record<string, unknown>) {
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch (err) {
    console.warn('[EditorDraftCache] Failed to persist draft cache:', err);
  }
}

function parseTimestamp(value: string | Date | number | null | undefined): number {
  if (value === null || value === undefined || value === '') {
    return NaN;
  }
  const timestamp = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : NaN;
}

export function useEditorDraftCache({
  cacheKey,
  enabled,
  supportsHtmlFormat,
  normalizeContentFormat,
  debounceMs = DEFAULT_DRAFT_CACHE_DEBOUNCE_MS,
}: UseEditorDraftCacheOptions): UseEditorDraftCacheResult {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWriteRef = useRef<PendingDraftWrite | null>(null);
  const invalidatedKeysRef = useRef<Set<string>>(new Set());
  const enabledRef = useRef(enabled);
  // Keep enabledRef current during render so callbacks never observe a stale toggle value.
  enabledRef.current = enabled;

  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingWriteRef.current = null;
    }
  }, [enabled]);

  const cancelPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const writeEntry = useCallback(
    (entry: PendingDraftWrite) => {
      if (!enabledRef.current) {
        return;
      }
      const normalizedFormat = entry.supportsHtmlFormat
        ? entry.contentFormat === 'html'
          ? 'html'
          : 'markdown'
        : undefined;
      safeWriteStorageItem(entry.key, {
        content: entry.content,
        ...(normalizedFormat ? { contentFormat: normalizedFormat } : {}),
        time: Date.now(),
      });
    },
    [],
  );

  const flushDraftCache = useCallback(() => {
    cancelPendingTimer();
    const pending = pendingWriteRef.current;
    pendingWriteRef.current = null;
    if (pending && !invalidatedKeysRef.current.has(pending.key)) {
      writeEntry(pending);
    }
  }, [cancelPendingTimer, writeEntry]);

  const persistDraftCacheNow = useCallback(
    (content: string, contentFormat: EditorContentFormat, overrideKey?: string) => {
      cancelPendingTimer();
      pendingWriteRef.current = null;
      if (!enabledRef.current) {
        return;
      }
      writeEntry({
        key: overrideKey || cacheKey,
        content,
        contentFormat: normalizeContentFormat(contentFormat),
        supportsHtmlFormat,
      });
    },
    [cacheKey, cancelPendingTimer, normalizeContentFormat, supportsHtmlFormat, writeEntry],
  );

  const scheduleDraftCache = useCallback(
    (content: string, contentFormat: EditorContentFormat) => {
      if (!enabledRef.current || invalidatedKeysRef.current.has(cacheKey)) {
        return;
      }
      // Capture the active cacheKey at edit time so flushing during route switches writes to the edited target.
      pendingWriteRef.current = {
        key: cacheKey,
        content,
        contentFormat: normalizeContentFormat(contentFormat),
        supportsHtmlFormat,
      };
      cancelPendingTimer();
      timerRef.current = setTimeout(() => {
        flushDraftCache();
      }, debounceMs);
    },
    [cacheKey, cancelPendingTimer, debounceMs, flushDraftCache, normalizeContentFormat, supportsHtmlFormat],
  );

  const clearDraftCache = useCallback(() => {
    cancelPendingTimer();
    pendingWriteRef.current = null;
    safeRemoveStorageItem(cacheKey);
  }, [cacheKey, cancelPendingTimer]);

  const invalidateDraftCacheKey = useCallback(
    (key: string) => {
      invalidatedKeysRef.current.add(key);
      if (pendingWriteRef.current?.key === key) {
        cancelPendingTimer();
        pendingWriteRef.current = null;
      }
      safeRemoveStorageItem(key);
    },
    [cancelPendingTimer],
  );

  const resolveCachedDraft = useCallback(
    (serverData?: ServerDraftSnapshot | null): CachedDraftEntry | null => {
      // Read enabled via ref so toggling local cache never invalidates this callback and triggers a refetch.
      if (!enabledRef.current) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(cacheKey);
      } catch (err) {
        console.warn('[EditorDraftCache] Failed to read cache entry:', err);
        return null;
      }
      if (!raw) {
        return null;
      }

      let parsed: Record<string, unknown>;
      try {
        const candidateJson = JSON.parse(raw);
        if (!candidateJson || typeof candidateJson !== 'object') {
          safeRemoveStorageItem(cacheKey);
          return null;
        }
        parsed = candidateJson as Record<string, unknown>;
      } catch (err) {
        console.warn('[EditorDraftCache] Corrupted cache entry cleared:', err);
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      const serverFormat = normalizeContentFormat(serverData?.contentFormat);
      const cachedFormat =
        supportsHtmlFormat && (parsed.contentFormat === 'html' || parsed.contentFormat === 'markdown')
          ? (parsed.contentFormat as EditorContentFormat)
          : serverFormat;
      const hasCachedContent = typeof parsed.content === 'string' && parsed.content.length > 0;
      const hasCachedFormatSwitch = supportsHtmlFormat && cachedFormat !== serverFormat;

      if (!hasCachedContent && !hasCachedFormatSwitch) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      // Prevent blank cached content from clobbering existing server content unless format changed.
      if (
        typeof parsed.content === 'string' &&
        parsed.content.trim() === '' &&
        serverData?.content &&
        !hasCachedFormatSwitch
      ) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      const candidateContent =
        typeof parsed.content === 'string' ? parsed.content : serverData?.content || '';
      const cacheTime = Number(parsed.time);
      if (!Number.isFinite(cacheTime) || cacheTime <= 0) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      const candidate: CachedDraftEntry = {
        content: candidateContent,
        contentFormat: cachedFormat,
        time: cacheTime,
      };

      if (!serverData || (!serverData.content && !hasCachedFormatSwitch)) {
        return candidate;
      }

      if (candidate.content === (serverData.content || '') && candidate.contentFormat === serverFormat) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      const serverTime = parseTimestamp(serverData.updatedAt);
      if (Number.isNaN(serverTime)) {
        return candidate;
      }

      // Discard stale local cache whenever the server timestamp is newer or equal so cross-device/MCP edits win.
      if (serverTime >= cacheTime) {
        safeRemoveStorageItem(cacheKey);
        return null;
      }

      return candidate;
    },
    [cacheKey, normalizeContentFormat, supportsHtmlFormat],
  );

  useEffect(() => {
    invalidatedKeysRef.current.delete(cacheKey);
    return () => {
      flushDraftCache();
    };
  }, [cacheKey, flushDraftCache]);

  return {
    resolveCachedDraft,
    scheduleDraftCache,
    persistDraftCacheNow,
    flushDraftCache,
    clearDraftCache,
    invalidateDraftCacheKey,
  };
}
