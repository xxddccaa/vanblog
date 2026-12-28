'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import RenderedMarkdown from '../RenderedMarkdown';

const SAVED_TABINDEX_ATTR = 'data-vb-saved-tabindex';
const CLAMP_TOLERANCE_PX = 1;
const INTERACTIVE_SELECTOR =
  'a[href], button, input, select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable="true"], [tabindex]';
const SCROLL_CONTAINER_CANDIDATE_SELECTOR =
  'pre, table, .katex-display, .mermaid, .bytemd-mermaid, .code-content-wrapper, .vb-diagram-container, [class*="overflow-"], [style*="overflow"]';
const FOCUS_CANDIDATE_SELECTOR = `${INTERACTIVE_SELECTOR}, ${SCROLL_CONTAINER_CANDIDATE_SELECTOR}`;
const SCROLLABLE_OVERFLOWS = new Set(['auto', 'scroll', 'overlay']);

const FADE_CLASS =
  "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-10 after:bg-gradient-to-b after:from-transparent after:to-vb-surface after:content-['']";

function isScrollableOverflowElement(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element);
  return SCROLLABLE_OVERFLOWS.has(style.overflowX) || SCROLLABLE_OVERFLOWS.has(style.overflowY);
}

function isFocusCandidate(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled') || element.closest('[inert]')) return false;
  return element.matches(INTERACTIVE_SELECTOR) || isScrollableOverflowElement(element);
}

function isFullyVisibleInUnscrolledViewport(element: HTMLElement, container: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.height === 0 && rect.width === 0) return false;
  const containerTop = container.getBoundingClientRect().top + (container.clientTop || 0);
  const top = rect.top - containerTop + container.scrollTop;
  const bottom = rect.bottom - containerTop + container.scrollTop;
  return top >= -CLAMP_TOLERANCE_PX && bottom <= container.clientHeight + CLAMP_TOLERANCE_PX;
}

function restoreElementTabindex(element: HTMLElement) {
  const saved = element.getAttribute(SAVED_TABINDEX_ATTR) ?? '';
  if (saved === '') element.removeAttribute('tabindex');
  else element.setAttribute('tabindex', saved);
  element.removeAttribute(SAVED_TABINDEX_ATTR);
}

function restoreTabindices(container: HTMLElement) {
  container.querySelectorAll<HTMLElement>(`[${SAVED_TABINDEX_ATTR}]`).forEach((element) => {
    restoreElementTabindex(element);
  });
}

function syncFocusables(container: HTMLElement, clamped: boolean) {
  // Query only interactive controls and likely scroll containers to avoid getComputedStyle on syntax tokens.
  container.querySelectorAll<HTMLElement>(FOCUS_CANDIDATE_SELECTOR).forEach((element) => {
    if (!isFocusCandidate(element)) return;
    if (
      element.getAttribute('tabindex') === '-1' &&
      element.getAttribute(SAVED_TABINDEX_ATTR) === null
    ) {
      return;
    }
    const rect = element.getBoundingClientRect();
    const rendered = rect.width > 0 || rect.height > 0;
    const keepTabbable =
      !clamped || (rendered && isFullyVisibleInUnscrolledViewport(element, container));

    if (keepTabbable) {
      if (element.getAttribute(SAVED_TABINDEX_ATTR) !== null) {
        restoreElementTabindex(element);
      }
      return;
    }
    if (!rendered) return;

    if (element.getAttribute(SAVED_TABINDEX_ATTR) === null) {
      element.setAttribute(SAVED_TABINDEX_ATTR, element.getAttribute('tabindex') ?? '');
    }
    if (element.getAttribute('tabindex') !== '-1') {
      element.setAttribute('tabindex', '-1');
    }
  });
}

function redirectClippedFocus(box: HTMLElement, target: HTMLElement) {
  box.scrollTop = 0;
  const cardRoot = box.closest('.vb-stretched-card');
  const titleLink = cardRoot?.querySelector<HTMLElement>('.vb-stretched-link');
  if (titleLink) {
    try {
      titleLink.focus({ preventScroll: true });
    } catch {
      titleLink.focus();
    }
  } else {
    target.blur();
  }
  box.scrollTop = 0;
}

export default function SummaryPreview({
  html,
  content,
  codeMaxLines,
}: {
  html: string;
  content: string;
  codeMaxLines?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [isClamped, setIsClamped] = useState(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const nextClamped = container.scrollHeight > container.clientHeight + CLAMP_TOLERANCE_PX;
    setIsClamped(nextClamped);
    syncFocusables(container, nextClamped);
    if (container.scrollTop !== 0) container.scrollTop = 0;

    const active = document.activeElement;
    if (
      nextClamped &&
      active instanceof HTMLElement &&
      container.contains(active) &&
      !isFullyVisibleInUnscrolledViewport(active, container)
    ) {
      redirectClippedFocus(container, active);
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const contentElement = contentRef.current;

    measure();

    let disposed = false;
    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (disposed || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!disposed) measure();
      });
    };

    window.addEventListener('resize', scheduleMeasure);
    container.addEventListener('load', scheduleMeasure, true);

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!container.contains(target)) return;
      const currentlyClamped = container.scrollHeight > container.clientHeight + CLAMP_TOLERANCE_PX;
      if (!currentlyClamped || isFullyVisibleInUnscrolledViewport(target, container)) {
        if (container.scrollTop !== 0) container.scrollTop = 0;
        return;
      }
      redirectClippedFocus(container, target);
    };
    container.addEventListener('focusin', handleFocusIn);

    const handleScroll = () => {
      if (container.scrollTop !== 0) container.scrollTop = 0;
    };
    container.addEventListener('scroll', handleScroll, { passive: true });

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleMeasure);
      observer.observe(container);
      if (contentElement) observer.observe(contentElement);
    }

    let mutationObserver: MutationObserver | undefined;
    if (typeof MutationObserver !== 'undefined' && contentElement) {
      mutationObserver = new MutationObserver(scheduleMeasure);
      mutationObserver.observe(contentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['open', 'style', 'class'],
      });
    }

    return () => {
      disposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('resize', scheduleMeasure);
      container.removeEventListener('load', scheduleMeasure, true);
      container.removeEventListener('focusin', handleFocusIn);
      container.removeEventListener('scroll', handleScroll);
      observer?.disconnect();
      mutationObserver?.disconnect();
      restoreTabindices(container);
    };
  }, [html, measure]);

  return (
    <div
      ref={containerRef}
      data-vb-summary-clamp="true"
      data-vb-summary-clamped={isClamped ? 'true' : undefined}
      className={`relative max-h-[10.5rem] overflow-hidden text-sm leading-relaxed text-vb-ink-secondary${
        isClamped ? ` ${FADE_CLASS}` : ''
      }`}
    >
      <div ref={contentRef}>
        <RenderedMarkdown html={html} content={content} codeMaxLines={codeMaxLines} embedded />
      </div>
    </div>
  );
}
