'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import RenderedMarkdown from '../RenderedMarkdown';

const SAVED_TABINDEX_ATTR = 'data-vb-saved-tabindex';
const CLIPPED_FOCUS_ATTR = 'data-vb-clipped-focus';
const CLAMP_TOLERANCE_PX = 1;
const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, summary, [tabindex]';

const FADE_CLASS =
  "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-10 after:bg-gradient-to-b after:from-transparent after:to-vb-surface after:content-['']";

function isOutsideVisibleArea(element: HTMLElement, containerRect: DOMRect): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.height === 0 && rect.width === 0) return false;
  return rect.top >= containerRect.bottom - 1 || rect.bottom <= containerRect.top + 1;
}

function restoreTabindices(container: HTMLElement) {
  container.querySelectorAll<HTMLElement>(`[${SAVED_TABINDEX_ATTR}]`).forEach((element) => {
    const saved = element.getAttribute(SAVED_TABINDEX_ATTR) ?? '';
    if (saved === '') element.removeAttribute('tabindex');
    else element.setAttribute('tabindex', saved);
    element.removeAttribute(SAVED_TABINDEX_ATTR);
    element.removeAttribute(CLIPPED_FOCUS_ATTR);
  });
}

function syncFocusables(container: HTMLElement, clamped: boolean) {
  const containerRect = container.getBoundingClientRect();
  container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR).forEach((element) => {
    if (element.getAttribute('tabindex') === '-1' && element.getAttribute(SAVED_TABINDEX_ATTR) === null) {
      return;
    }
    if (element.getAttribute(SAVED_TABINDEX_ATTR) === null) {
      element.setAttribute(SAVED_TABINDEX_ATTR, element.getAttribute('tabindex') ?? '');
    }
    const saved = element.getAttribute(SAVED_TABINDEX_ATTR) ?? '';
    if (clamped && isOutsideVisibleArea(element, containerRect)) {
      element.setAttribute('tabindex', '-1');
      element.setAttribute(CLIPPED_FOCUS_ATTR, 'true');
      return;
    }
    if (saved === '') element.removeAttribute('tabindex');
    else element.setAttribute('tabindex', saved);
    element.removeAttribute(SAVED_TABINDEX_ATTR);
    element.removeAttribute(CLIPPED_FOCUS_ATTR);
  });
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
    if (!nextClamped && container.scrollTop !== 0) container.scrollTop = 0;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const contentElement = contentRef.current;

    measure();

    const handleResize = () => measure();
    window.addEventListener('resize', handleResize);
    container.addEventListener('load', handleResize, true);

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const containerRect = container.getBoundingClientRect();
      if (!isOutsideVisibleArea(target, containerRect)) return;
      const cardRoot = container.closest('.vb-stretched-card');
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
      container.scrollTop = 0;
    };
    container.addEventListener('focusin', handleFocusIn);

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure());
      observer.observe(container);
      if (contentElement) observer.observe(contentElement);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      container.removeEventListener('load', handleResize, true);
      container.removeEventListener('focusin', handleFocusIn);
      observer?.disconnect();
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
