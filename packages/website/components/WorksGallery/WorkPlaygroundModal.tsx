"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "../Link";
import type { PublicWorkItem } from "../../api/works";
import { acquireBodyScrollLock } from "../../utils/bodyScrollLock";
import {
  acquireKeyboardLayer,
  isTopKeyboardLayer,
  KEYBOARD_LAYER_WORK_PLAYGROUND,
} from "../../utils/keyboardLayers";
import styles from "../../styles/works-gallery.module.css";

const HtmlArticleViewer = dynamic(() => import("../HtmlArticleViewer"), {
  ssr: false,
});

export const WORK_PREVIEW_CACHE_LIMIT = 12;

export const WORK_PLAYGROUND_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

const FULLSCREEN_PREVIEW_SELECTOR = ".vb-html-preview-card--fullscreen";

export interface WorkPreviewPayload {
  id: number;
  title: string;
  path: string;
  content: string;
}

export interface WorkPlaygroundModalProps {
  work: PublicWorkItem;
  items: PublicWorkItem[];
  onClose: () => void;
  onSelectWork: (work: PublicWorkItem) => void;
}

interface PreviewState {
  key: string;
  status: "loading" | "ready" | "error";
  data?: WorkPreviewPayload;
}

const previewCache = new Map<string, WorkPreviewPayload>();

export function clearWorkPreviewCache(): void {
  previewCache.clear();
}

function readPreviewCache(key: string): WorkPreviewPayload | null {
  const cached = previewCache.get(key);
  if (!cached) {
    return null;
  }
  previewCache.delete(key);
  previewCache.set(key, cached);
  return cached;
}

function writePreviewCache(key: string, payload: WorkPreviewPayload): void {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  }
  previewCache.set(key, payload);
  while (previewCache.size > WORK_PREVIEW_CACHE_LIMIT) {
    const oldest = previewCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    previewCache.delete(oldest);
  }
}

function getWorkSegment(work: PublicWorkItem): string {
  return String(work.path || work.pathname || work.id || "").trim();
}

function buildPreviewCacheKey(work: PublicWorkItem, segment: string): string {
  return JSON.stringify([work.id, work.updatedAt || "", segment]);
}

function buildDetailHref(segment: string): string {
  return `/post/${encodeURIComponent(segment)}`;
}

function buildPreviewUrl(workId: number): string {
  return `/works/preview/${encodeURIComponent(String(workId))}`;
}

function getFullscreenCard(dialog: HTMLElement | null): HTMLElement | null {
  return dialog?.querySelector<HTMLElement>(FULLSCREEN_PREVIEW_SELECTOR) ?? null;
}

function getPreviewFocusables(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(WORK_PLAYGROUND_FOCUSABLE_SELECTOR)).filter(
    (node) =>
      !node.hasAttribute("hidden") &&
      node.getAttribute("aria-hidden") !== "true" &&
      !node.closest("[inert]"),
  );
}

function isAbortError(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && (error as { name?: string }).name === "AbortError";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

export function WorkPlaygroundModal({
  work,
  items,
  onClose,
  onSelectWork,
}: WorkPlaygroundModalProps) {
  const safeItems = Array.isArray(items) ? items : [];
  const currentSegment = getWorkSegment(work);
  const workId = Number(work.id);
  const currentCacheKey = buildPreviewCacheKey(work, currentSegment);
  const detailHref = buildDetailHref(currentSegment);
  const [previewState, setPreviewState] = useState<PreviewState>(() => ({
    key: currentCacheKey,
    status: "loading",
  }));
  const [retryNonce, setRetryNonce] = useState(0);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const focusSentinelRef = useRef<HTMLSpanElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const releaseScrollLockRef = useRef<(() => void) | null>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const onCloseRef = useRef(onClose);
  const onSelectWorkRef = useRef(onSelectWork);
  const itemsRef = useRef(safeItems);
  const workRef = useRef(work);

  onCloseRef.current = onClose;
  onSelectWorkRef.current = onSelectWork;
  itemsRef.current = safeItems;
  workRef.current = work;

  const currentIndex = useMemo(() => {
    const index = safeItems.findIndex((item) => item.id === work.id);
    return index >= 0 ? index : 0;
  }, [safeItems, work.id]);
  const totalItems = safeItems.length || 1;

  const restoreTriggerFocus = useCallback(() => {
    const target = previousFocusRef.current;
    if (target && target.isConnected) {
      target.focus({ preventScroll: true });
    }
  }, []);

  const closeModal = useCallback(() => {
    releaseScrollLockRef.current?.();
    releaseScrollLockRef.current = null;
    restoreTriggerFocus();
    onCloseRef.current();
  }, [restoreTriggerFocus]);

  const selectRelativeWork = useCallback((delta: number) => {
    const list = itemsRef.current;
    if (list.length <= 1) {
      return;
    }
    const activeWork = workRef.current;
    let index = list.findIndex((item) => item.id === activeWork.id);
    if (index < 0) {
      const activeSegment = getWorkSegment(activeWork);
      index = list.findIndex((item) => getWorkSegment(item) === activeSegment);
    }
    if (index < 0) {
      index = 0;
    }
    const nextIndex = (index + delta + list.length) % list.length;
    onSelectWorkRef.current(list[nextIndex]);
  }, []);

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    releaseScrollLockRef.current = acquireBodyScrollLock();
    const releaseKeyboardLayer = acquireKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND);
    dialogRef.current?.focus({ preventScroll: true });

    return () => {
      releaseKeyboardLayer();
      releaseScrollLockRef.current?.();
      releaseScrollLockRef.current = null;
      restoreTriggerFocus();
    };
  }, [restoreTriggerFocus]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const syncFullscreenUi = () => {
      const fullscreen = Boolean(getFullscreenCard(dialog));
      for (const region of [headerRef.current, footerRef.current]) {
        if (!region) {
          continue;
        }
        if (fullscreen) {
          region.setAttribute("inert", "");
          region.setAttribute("aria-hidden", "true");
        } else {
          region.removeAttribute("inert");
          region.removeAttribute("aria-hidden");
        }
      }
      if (focusSentinelRef.current) {
        focusSentinelRef.current.tabIndex = fullscreen ? 0 : -1;
      }
    };
    syncFullscreenUi();
    const observer = new MutationObserver(syncFullscreenUi);
    observer.observe(dialog, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }
      const fullscreenCard = getFullscreenCard(dialog);
      if (!fullscreenCard) {
        return;
      }
      const target = event.target;
      if (target instanceof Node && fullscreenCard.contains(target)) {
        return;
      }
      getPreviewFocusables(fullscreenCard)[0]?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn, true);
    return () => document.removeEventListener("focusin", onFocusIn, true);
  }, []);

  useEffect(() => {
    if (!currentSegment || !Number.isInteger(workId) || workId <= 0) {
      setPreviewState({ key: currentCacheKey, status: "error" });
      return;
    }

    const cached = readPreviewCache(currentCacheKey);
    if (cached) {
      setPreviewState({ key: currentCacheKey, status: "ready", data: cached });
      return;
    }

    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;
    setPreviewState({ key: currentCacheKey, status: "loading" });

    void (async () => {
      try {
        const response = await fetch(buildPreviewUrl(workId), {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        if (!response.ok) {
          throw new Error(`Preview request failed (${response.status})`);
        }
        const json = await response.json();
        if (controller.signal.aborted) {
          return;
        }
        if (!json || typeof json.content !== "string") {
          throw new Error("Invalid preview payload");
        }
        const responseId =
          typeof json.id === "number"
            ? json.id
            : typeof json.id === "string" && json.id.trim() !== ""
              ? Number(json.id)
              : Number.NaN;
        if (!Number.isFinite(responseId) || responseId !== workId) {
          throw new Error("Preview payload does not match the requested work");
        }
        const payload: WorkPreviewPayload = {
          id: responseId,
          title: typeof json.title === "string" ? json.title : work.title,
          path: typeof json.path === "string" ? json.path : currentSegment,
          content: json.content,
        };
        writePreviewCache(currentCacheKey, payload);
        setPreviewState({ key: currentCacheKey, status: "ready", data: payload });
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return;
        }
        setPreviewState({ key: currentCacheKey, status: "error" });
      } finally {
        if (activeRequestRef.current === controller) {
          activeRequestRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
      }
    };
  }, [currentCacheKey, currentSegment, retryNonce, workId]);

  useEffect(() => {
    const focusFullscreenFromTop = (fullscreenCard: HTMLElement): boolean => {
      const iframe = fullscreenCard.querySelector<HTMLIFrameElement>("iframe");
      if (!iframe) {
        return false;
      }
      // Keep the native Shift+Tab default so Chromium carries focus from the
      // frame into the sandbox's last focusable control.
      iframe.focus({ preventScroll: true });
      return true;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopKeyboardLayer(KEYBOARD_LAYER_WORK_PLAYGROUND)) {
        return;
      }
      const dialog = dialogRef.current;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const fullscreenCard = getFullscreenCard(dialog);
        if (fullscreenCard) {
          const fullscreenButton = fullscreenCard.querySelector<HTMLButtonElement>(
            '[data-vb-action="fullscreen"]',
          );
          fullscreenButton?.click();
          fullscreenButton?.focus({ preventScroll: true });
          return;
        }
        closeModal();
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (isEditableTarget(event.target)) {
          return;
        }
        if (getFullscreenCard(dialog)) {
          return;
        }
        event.preventDefault();
        selectRelativeWork(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }

      if (event.key !== "Tab" || !dialog) {
        return;
      }

      const fullscreenCard = getFullscreenCard(dialog);
      if (fullscreenCard) {
        const focusables = getPreviewFocusables(fullscreenCard);
        if (focusables.length === 0) {
          event.preventDefault();
          dialog.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const insideFullscreen = active instanceof Node && fullscreenCard.contains(active);
        if (event.shiftKey) {
          if (active === first || active === dialog || !insideFullscreen) {
            if (!focusFullscreenFromTop(fullscreenCard)) {
              event.preventDefault();
              last.focus({ preventScroll: true });
            }
          }
          return;
        }
        if (active === dialog || !insideFullscreen) {
          event.preventDefault();
          first.focus({ preventScroll: true });
          return;
        }
        if (active === last && !(active instanceof HTMLIFrameElement)) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
        return;
      }

      const focusables = getPreviewFocusables(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    // Capture before lower overlays so only the top playground layer handles Escape.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [closeModal, selectRelativeWork]);

  const activeState = previewState.key === currentCacheKey ? previewState : null;
  const categoryLabels = useMemo(() => {
    const source = Array.isArray(work.categories) && work.categories.length
      ? work.categories
      : work.category
        ? [work.category]
        : [];
    return Array.from(new Set(source.map((item) => String(item || "").trim()).filter(Boolean)));
  }, [work.categories, work.category]);
  const tagLabels = useMemo(
    () => (Array.isArray(work.tags) ? work.tags.map((tag) => String(tag || "").trim()).filter(Boolean) : []),
    [work.tags],
  );

  const handleRetry = () => {
    setPreviewState({ key: currentCacheKey, status: "loading" });
    setRetryNonce((value) => value + 1);
  };

  return (
    <div
      className={styles.modalBackdrop}
      data-testid="work-playground-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeModal();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="work-playground-title"
        tabIndex={-1}
      >
        <header ref={headerRef} className={styles.modalHeader}>
          <div className={styles.modalTitleGroup}>
            <div className={styles.modalTitleRow}>
              <span className={styles.modalBadge}>LIVE HTML</span>
              <h2 id="work-playground-title" className={styles.modalTitle}>
                {work.title}
              </h2>
            </div>
            {(categoryLabels.length > 0 || tagLabels.length > 0) && (
              <div className={styles.modalMeta}>
                {categoryLabels.map((category) => (
                  <span key={`category-${category}`} className={styles.modalMetaChip}>
                    {category}
                  </span>
                ))}
                {tagLabels.slice(0, 4).map((tag) => (
                  <span key={`tag-${tag}`} className={styles.modalMetaChip}>
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.modalActionBtn}
              data-testid="work-playground-prev"
              disabled={safeItems.length <= 1}
              onClick={() => selectRelativeWork(-1)}
            >
              ← 上一件
            </button>
            <span className={styles.modalCounter} data-testid="work-playground-counter">
              {currentIndex + 1} / {totalItems}
            </span>
            <button
              type="button"
              className={styles.modalActionBtn}
              data-testid="work-playground-next"
              disabled={safeItems.length <= 1}
              onClick={() => selectRelativeWork(1)}
            >
              下一件 →
            </button>
            <Link
              href={detailHref}
              className={`${styles.modalActionBtn} ${styles.modalDetailLink}`}
              data-testid="work-playground-detail-link"
            >
              完整详情页 ↗
            </Link>
            <button
              type="button"
              className={styles.modalCloseBtn}
              data-testid="work-playground-close"
              aria-label="关闭实时试玩"
              onClick={closeModal}
            >
              关闭
            </button>
          </div>
        </header>

        <div className={styles.modalStage}>
          {activeState?.status === "ready" && activeState.data ? (
            <div className={styles.viewerHost} data-testid="work-playground-viewer">
              <HtmlArticleViewer
                html={activeState.data.content}
                title={activeState.data.title || work.title}
                initialHeight={580}
              />
            </div>
          ) : activeState?.status === "error" ? (
            <div className={styles.errorState} role="alert" data-testid="work-playground-error">
              <p className={styles.errorTitle}>实时试玩加载失败</p>
              <p>请重试，或前往作品详情页查看。</p>
              <div className={styles.errorActions}>
                <button
                  type="button"
                  className={styles.cardAction}
                  data-testid="work-playground-retry"
                  onClick={handleRetry}
                >
                  重试
                </button>
                <Link href={detailHref} className={styles.errorLink}>
                  完整详情页 ↗
                </Link>
              </div>
            </div>
          ) : (
            <div
              className={styles.loading}
              role="status"
              aria-live="polite"
              data-testid="work-playground-loading"
            >
              <div className={styles.loadingBanner}>
                <span>正在加载交互作品...</span>
                <span className={styles.loadingNote}>Esc 关闭</span>
              </div>
              <div className={styles.skeletonBlock} />
              <div className={`${styles.skeletonBlock} ${styles.skeletonTall}`} />
            </div>
          )}
          <span
            ref={focusSentinelRef}
            className={styles.focusSentinel}
            data-testid="work-playground-focus-sentinel"
            onFocus={() => {
              const card = getFullscreenCard(dialogRef.current);
              if (!card) {
                return;
              }
              getPreviewFocusables(card)[0]?.focus({ preventScroll: true });
            }}
          />
        </div>

        <div ref={footerRef} className={styles.modalFooter}>
          <button
            type="button"
            className={styles.modalCloseBtn}
            data-testid="work-playground-close-sandbox"
            onClick={closeModal}
          >
            关闭试玩
          </button>
        </div>
      </div>
    </div>
  );
}

export default WorkPlaygroundModal;
