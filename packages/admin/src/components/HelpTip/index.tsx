import { QuestionCircleOutlined } from '@ant-design/icons';
import { Popover, type PopoverProps } from 'antd';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface HelpTipProps {
  title?: React.ReactNode;
  content: React.ReactNode;
  placement?: PopoverProps['placement'];
  maxWidth?: number;
  ariaLabel?: string;
  style?: React.CSSProperties;
}

interface ViewportBounds {
  contentMaxWidth: number;
  contentMaxHeight: number;
  resolvedPlacement: NonNullable<PopoverProps['placement']>;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function HelpTip({
  title,
  content,
  placement,
  maxWidth = 420,
  ariaLabel,
  style,
}: HelpTipProps) {
  const [open, setOpen] = useState(false);
  const [bounds, setBounds] = useState<ViewportBounds>(() => ({
    contentMaxWidth: maxWidth,
    contentMaxHeight: 360,
    resolvedPlacement: placement || 'bottom',
  }));

  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const triggerHoveredRef = useRef(false);
  const popoverHoveredRef = useRef(false);
  const popoverHoverCleanupRef = useRef<(() => void) | null>(null);
  const focusContentOnOpenRef = useRef(false);
  // Prevent re-opening the popover immediately when closing restores keyboard focus to the trigger.
  const suppressFocusOpenRef = useRef(false);

  const resolvedLabel = ariaLabel || (typeof title === 'string' && title ? title : '查看说明');

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const computeViewportBounds = useCallback((): ViewportBounds => {
    const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;

    // Reserve horizontal padding for the popover card and viewport gutters.
    const horizontalPadding = 48;
    const contentMaxWidth = Math.max(180, Math.min(maxWidth, vw - horizontalPadding));

    // Reserve vertical space for popover chrome (title bar, padding, arrow, and viewport margins)
    // and constrain height to the larger side relative to the trigger so dom-align stays in-bounds.
    const chromeOverhead = title ? 84 : 48;
    const rect = triggerRef.current?.getBoundingClientRect();
    const spaceBelow = rect ? Math.max(0, vh - rect.bottom - 12) : vh - 24;
    const spaceAbove = rect ? Math.max(0, rect.top - 12) : vh - 24;
    const sideSpace = Math.max(spaceBelow, spaceAbove);
    const maxFitInSide = Math.max(48, sideSpace - chromeOverhead);
    const maxFitInViewport = Math.max(48, vh - 24 - chromeOverhead);
    const contentMaxHeight = Math.min(360, maxFitInSide, maxFitInViewport);

    const resolvedPlacement =
      placement || (spaceBelow >= spaceAbove ? 'bottom' : 'top');

    return {
      contentMaxWidth,
      contentMaxHeight,
      resolvedPlacement,
    };
  }, [maxWidth, placement, title]);

  const openPopover = useCallback(
    (focusContent = false) => {
      clearCloseTimer();
      if (focusContent) {
        focusContentOnOpenRef.current = true;
      }
      setBounds(computeViewportBounds());
      setOpen(true);
    },
    [clearCloseTimer, computeViewportBounds],
  );

  const closePopover = useCallback(
    (restoreFocusToTrigger = false) => {
      clearCloseTimer();
      triggerHoveredRef.current = false;
      popoverHoveredRef.current = false;
      focusContentOnOpenRef.current = false;
      setOpen(false);
      if (restoreFocusToTrigger && triggerRef.current) {
        suppressFocusOpenRef.current = true;
        triggerRef.current.focus();
      }
    },
    [clearCloseTimer],
  );

  const isHovered = useCallback(
    () => triggerHoveredRef.current || popoverHoveredRef.current,
    [],
  );

  const isFocusInside = useCallback(() => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      return false;
    }
    if (triggerRef.current?.contains(active) || contentRef.current?.contains(active)) {
      return true;
    }
    const popoverRoot = contentRef.current?.closest('.ant-popover');
    return Boolean(popoverRoot && popoverRoot.contains(active));
  }, []);

  const scheduleCloseIfIdle = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!isHovered() && !isFocusInside()) {
        setOpen(false);
      }
    }, 120);
  }, [clearCloseTimer, isFocusInside, isHovered]);

  useEffect(() => {
    return () => {
      clearCloseTimer();
      popoverHoverCleanupRef.current?.();
      popoverHoverCleanupRef.current = null;
    };
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleResize = (event?: Event) => {
      if (event?.target === contentRef.current) {
        return;
      }
      setBounds(computeViewportBounds());
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }
      const inTrigger = Boolean(triggerRef.current?.contains(target));
      const popoverRoot = contentRef.current?.closest('.ant-popover');
      const inPopover = Boolean(
        contentRef.current?.contains(target) || (popoverRoot && popoverRoot.contains(target)),
      );
      if (!inTrigger && !inPopover) {
        closePopover(false);
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleResize, true);
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [closePopover, computeViewportBounds, open]);

  const handleContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      popoverHoverCleanupRef.current?.();
      popoverHoverCleanupRef.current = null;
      contentRef.current = node;
      if (!node) {
        popoverHoveredRef.current = false;
        return;
      }

      // Attach hover listeners to the entire .ant-popover root so title and padding keep hover alive.
      const hoverTarget = node.closest('.ant-popover') || node;
      const handlePopoverEnter = () => {
        popoverHoveredRef.current = true;
        clearCloseTimer();
      };
      const handlePopoverLeave = () => {
        popoverHoveredRef.current = false;
        scheduleCloseIfIdle();
      };
      hoverTarget.addEventListener('mouseenter', handlePopoverEnter);
      hoverTarget.addEventListener('mouseover', handlePopoverEnter);
      hoverTarget.addEventListener('mouseleave', handlePopoverLeave);
      popoverHoverCleanupRef.current = () => {
        hoverTarget.removeEventListener('mouseenter', handlePopoverEnter);
        hoverTarget.removeEventListener('mouseover', handlePopoverEnter);
        hoverTarget.removeEventListener('mouseleave', handlePopoverLeave);
      };

      if (focusContentOnOpenRef.current) {
        focusContentOnOpenRef.current = false;
        window.requestAnimationFrame(() => node.focus());
      }
    },
    [clearCloseTimer, scheduleCloseIfIdle],
  );

  const scrollContentBy = (delta: number | 'home' | 'end') => {
    const el = contentRef.current;
    if (!el) {
      return;
    }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (delta === 'home') {
      el.scrollTop = 0;
    } else if (delta === 'end') {
      el.scrollTop = maxScroll;
    } else {
      el.scrollTop = Math.max(0, Math.min(maxScroll, el.scrollTop + delta));
    }
  };

  const handleBlurCheck = () => {
    window.setTimeout(() => {
      if (!isHovered() && !isFocusInside()) {
        setOpen(false);
      }
    }, 0);
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      closePopover(false);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPopover(true);
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey) {
      if (open && contentRef.current) {
        event.preventDefault();
        contentRef.current.focus();
      } else if (open) {
        event.preventDefault();
        focusContentOnOpenRef.current = true;
      }
      return;
    }
    if (
      open &&
      (event.key === 'ArrowDown' ||
        event.key === 'PageDown' ||
        event.key === 'End' ||
        event.key === 'Home')
    ) {
      event.preventDefault();
      if (contentRef.current) {
        contentRef.current.focus();
        const pageStep = Math.max(80, Math.round(contentRef.current.clientHeight * 0.8));
        if (event.key === 'ArrowDown') scrollContentBy(48);
        else if (event.key === 'PageDown') scrollContentBy(pageStep);
        else if (event.key === 'End') scrollContentBy('end');
        else if (event.key === 'Home') scrollContentBy('home');
      }
    }
  };

  const handleContentKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopover(true);
      return;
    }

    const container = contentRef.current;
    if (!container) {
      return;
    }

    if (event.key === 'Tab') {
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (event.shiftKey && event.target === container) {
        event.preventDefault();
        closePopover(true);
        return;
      }
      if (!event.shiftKey) {
        const atEnd =
          focusables.length === 0 ||
          event.target === focusables[focusables.length - 1];
        if (atEnd) {
          event.preventDefault();
          closePopover(true);
          return;
        }
      }
      return;
    }

    if (event.target !== container) {
      return;
    }

    const pageStep = Math.max(80, Math.round(container.clientHeight * 0.8));
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      scrollContentBy(48);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      scrollContentBy(-48);
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      scrollContentBy(pageStep);
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      scrollContentBy(-pageStep);
    } else if (event.key === 'Home') {
      event.preventDefault();
      scrollContentBy('home');
    } else if (event.key === 'End') {
      event.preventDefault();
      scrollContentBy('end');
    }
  };

  const overlayMaxWidth = Math.min(maxWidth + 32, bounds.contentMaxWidth + 32);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closePopover(false);
        } else {
          openPopover(false);
        }
      }}
      trigger={[]}
      placement={bounds.resolvedPlacement}
      title={title}
      overlayStyle={{ maxWidth: overlayMaxWidth }}
      content={
        <div
          ref={handleContentRef}
          tabIndex={0}
          role="region"
          aria-label={resolvedLabel}
          data-testid="admin-help-tip-content"
          className="admin-help-tip-content"
          onBlur={handleBlurCheck}
          onKeyDown={handleContentKeyDown}
          style={{
            maxWidth: bounds.contentMaxWidth,
            maxHeight: bounds.contentMaxHeight,
            overflowY: 'auto',
            fontSize: 13,
            lineHeight: 1.6,
          }}
        >
          {content}
        </div>
      }
    >
      <span
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-label={resolvedLabel}
        aria-expanded={open}
        data-testid="admin-help-tip"
        className="admin-help-tip-trigger"
        onMouseEnter={() => {
          triggerHoveredRef.current = true;
          openPopover(false);
        }}
        onMouseLeave={() => {
          triggerHoveredRef.current = false;
          scheduleCloseIfIdle();
        }}
        onFocus={() => {
          if (suppressFocusOpenRef.current) {
            suppressFocusOpenRef.current = false;
            return;
          }
          openPopover(false);
        }}
        onBlur={handleBlurCheck}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          openPopover(false);
        }}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          marginLeft: 6,
          color: 'inherit',
          opacity: 0.48,
          cursor: 'help',
          verticalAlign: 'middle',
          transition: 'opacity 0.15s ease',
          ...style,
        }}
      >
        <QuestionCircleOutlined style={{ fontSize: 13 }} />
      </span>
    </Popover>
  );
}
