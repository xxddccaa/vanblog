"use client";

import throttle from "lodash/throttle";
import React, { useEffect, useState } from "react";
import MarkdownTocBar from "../MarkdownTocBar";
import type { NavItem } from "../MarkdownTocBar/dom";
import { acquireBodyScrollLock } from "../../utils/bodyScrollLock";
import {
  acquireKeyboardLayer,
  isTopKeyboardLayer,
  KEYBOARD_LAYER_MOBILE_TOC,
} from "../../utils/keyboardLayers";

const FLOATING_TRIGGER_SCROLL_Y = 260;

const getScrollTop = (): number =>
  window.pageYOffset ||
  document.documentElement.scrollTop ||
  document.body.scrollTop ||
  0;

export default function TocMobile(props: { content?: string; items?: NavItem[] }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showFab, setShowFab] = useState(false);

  useEffect(() => {
    const onScroll = throttle(() => {
      setShowFab(getScrollTop() > FLOATING_TRIGGER_SCROLL_Y);
    }, 180);

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      onScroll.cancel();
    };
  }, []);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    const releaseScroll = acquireBodyScrollLock();
    const releaseKeyboard = acquireKeyboardLayer(KEYBOARD_LAYER_MOBILE_TOC);

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        isTopKeyboardLayer(KEYBOARD_LAYER_MOBILE_TOC)
      ) {
        event.preventDefault();
        setDrawerOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseKeyboard();
      releaseScroll();
    };
  }, [drawerOpen]);

  return (
    <>
      <section aria-label="文章目录" className="toc-mobile block lg:hidden">
        <MarkdownTocBar
          content={props.content}
          items={props.items}
          headingOffset={56}
          mobile={true}
        />
      </section>

      {showFab && (
        <button
          type="button"
          data-testid="mobile-toc-fab"
          aria-label="打开文章目录"
          title="文章目录"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
          className="fixed right-4 bottom-[5.25rem] z-[90] flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-vb-border bg-vb-surface text-vb-ink-secondary shadow-vb-md transition-transform hover:scale-105 hover:text-vb-accent lg:hidden"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="8" y1="6" x2="21" y2="6" />
            <line x1="8" y1="12" x2="21" y2="12" />
            <line x1="8" y1="18" x2="21" y2="18" />
            <line x1="3" y1="6" x2="3.01" y2="6" />
            <line x1="3" y1="12" x2="3.01" y2="12" />
            <line x1="3" y1="18" x2="3.01" y2="18" />
          </svg>
        </button>
      )}

      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="文章目录"
          data-testid="mobile-toc-drawer"
          className="fixed inset-0 z-[120] flex justify-end bg-black/45 lg:hidden"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setDrawerOpen(false);
            }
          }}
        >
          <div className="flex h-full w-full max-w-xs flex-col bg-vb-surface p-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-vb-border pb-3">
              <span className="text-sm font-semibold text-vb-ink">文章目录</span>
              <button
                type="button"
                aria-label="关闭目录"
                data-testid="mobile-toc-close-btn"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md border border-vb-border px-2.5 py-1 text-xs text-vb-ink-secondary hover:text-vb-ink"
              >
                关闭
              </button>
            </div>
            <div className="mt-3 flex-1 overflow-y-auto pr-1">
              <MarkdownTocBar
                content={props.content}
                items={props.items}
                headingOffset={56}
                mobile={true}
                flat={true}
                onSelectHeading={() => setDrawerOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
