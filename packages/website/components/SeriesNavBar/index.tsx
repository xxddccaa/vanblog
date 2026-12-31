"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "../Link";
import { getTarget } from "../Link/tools";
import { getArticlePath } from "../../utils/getArticlePath";
import { splitLeadingEmoji } from "../../utils/splitLeadingEmoji";
import {
  type ArticleSeriesNavEntry,
  type PublicSeriesChapterItem,
  getPublicArticleSeriesNav,
  getPublicSeriesItems,
} from "../../api/series";
import { acquireBodyScrollLock } from "../../utils/bodyScrollLock";
import {
  acquireKeyboardLayer,
  isTopKeyboardLayer,
  KEYBOARD_LAYER_SERIES_TOC,
} from "../../utils/keyboardLayers";

const TOC_PAGE_SIZE = 30;

const getChapterPage = (chapter?: number): number =>
  Math.max(1, Math.ceil(Math.max(1, Number(chapter) || 1) / TOC_PAGE_SIZE));

export default function SeriesNavBar(props: {
  articleId: number;
  openArticleLinksInNewWindow: boolean;
}) {
  const [seriesList, setSeriesList] = useState<ArticleSeriesNavEntry[]>([]);
  const [selectedSeriesId, setSelectedSeriesId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerItems, setDrawerItems] = useState<PublicSeriesChapterItem[]>([]);
  const [drawerTotal, setDrawerTotal] = useState(0);
  const [drawerPage, setDrawerPage] = useState(1);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const tocRequestSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    tocRequestSeqRef.current += 1;
    setDrawerOpen(false);
    setDrawerItems([]);
    setDrawerPage(1);
    setDrawerLoading(false);

    void getPublicArticleSeriesNav(props.articleId).then((entries) => {
      if (!active) return;
      setSeriesList(entries);
      setSelectedSeriesId(entries[0]?.id ?? null);
    });

    return () => {
      active = false;
      tocRequestSeqRef.current += 1;
    };
  }, [props.articleId]);

  const activeEntry =
    seriesList.find((entry) => entry.id === selectedSeriesId) ?? seriesList[0] ?? null;

  const loadTocPage = async (slug: string, page: number) => {
    const requestSeq = tocRequestSeqRef.current + 1;
    tocRequestSeqRef.current = requestSeq;
    setDrawerLoading(true);
    try {
      const res = await getPublicSeriesItems(slug, page, TOC_PAGE_SIZE);
      if (tocRequestSeqRef.current !== requestSeq) {
        return;
      }
      setDrawerItems(res.items);
      setDrawerTotal(res.total);
      setDrawerPage(res.page);
    } finally {
      if (tocRequestSeqRef.current === requestSeq) {
        setDrawerLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!drawerOpen || !activeEntry) {
      return;
    }
    const releaseScroll = acquireBodyScrollLock();
    const releaseKeyboard = acquireKeyboardLayer(KEYBOARD_LAYER_SERIES_TOC);
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        isTopKeyboardLayer(KEYBOARD_LAYER_SERIES_TOC)
      ) {
        event.preventDefault();
        tocRequestSeqRef.current += 1;
        setDrawerLoading(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseKeyboard();
      releaseScroll();
    };
  }, [drawerOpen, activeEntry]);

  if (!activeEntry) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(drawerTotal / TOC_PAGE_SIZE));
  const linkTarget = getTarget(props.openArticleLinksInNewWindow);
  const prevChapter = splitLeadingEmoji(activeEntry.previous?.title);
  const nextChapter = splitLeadingEmoji(activeEntry.next?.title);

  const handleOpenToc = () => {
    setDrawerOpen(true);
    void loadTocPage(activeEntry.slug, getChapterPage(activeEntry.chapter));
  };

  const handleSwitchSeries = (nextId: number) => {
    setSelectedSeriesId(nextId);
    const nextEntry = seriesList.find((entry) => entry.id === nextId);
    if (drawerOpen && nextEntry) {
      void loadTocPage(nextEntry.slug, getChapterPage(nextEntry.chapter));
    }
  };

  return (
    <div
      className="mt-6 rounded-xl border border-vb-border bg-vb-surface-muted/40 p-4"
      data-testid="series-nav-bar"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center rounded-md border border-vb-border-strong px-2 py-0.5 text-xs font-medium text-vb-accent">
            专栏
          </span>
          {seriesList.length > 1 ? (
            <select
              aria-label="切换所属专栏"
              data-testid="series-nav-switcher"
              value={activeEntry.id}
              onChange={(event) => handleSwitchSeries(Number(event.target.value))}
              className="max-w-full rounded-md border border-vb-border bg-vb-surface px-2 py-1 text-sm font-semibold text-vb-ink"
            >
              {seriesList.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title}
                </option>
              ))}
            </select>
          ) : (
            <Link
              href={`/series/${encodeURIComponent(activeEntry.slug)}`}
              className="truncate text-sm font-semibold text-vb-ink transition-colors hover:text-vb-accent"
            >
              {activeEntry.title}
            </Link>
          )}
          <span
            className="text-xs text-vb-ink-muted tabular-nums"
            data-testid="series-nav-progress"
          >
            第 {activeEntry.chapter} / {activeEntry.total} 章
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/series/${encodeURIComponent(activeEntry.slug)}`}
            className="text-xs text-vb-ink-secondary transition-colors hover:text-vb-accent"
          >
            专栏主页
          </Link>
          <button
            type="button"
            data-testid="series-toc-open-btn"
            onClick={handleOpenToc}
            className="rounded-md border border-vb-border px-2.5 py-1 text-xs font-medium text-vb-ink transition-colors hover:border-vb-accent hover:text-vb-accent"
          >
            展开目录
          </button>
        </div>
      </div>

      {(activeEntry.previous || activeEntry.next) && (
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-vb-border pt-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            {activeEntry.previous && (
              <Link
                href={`/post/${getArticlePath(activeEntry.previous)}`}
                target={linkTarget}
                data-testid="series-prev-link"
                className="group block"
              >
                <div className="text-xs text-vb-ink-muted">上一章</div>
                <div className="mt-0.5 flex min-h-6 items-center gap-1.5 leading-6 text-vb-ink-secondary transition-colors group-hover:text-vb-accent">
                  {prevChapter.emoji && (
                    <span className="shrink-0 leading-none" aria-hidden="true">
                      {prevChapter.emoji}
                    </span>
                  )}
                  <span className="line-clamp-1 break-words">{prevChapter.text}</span>
                </div>
              </Link>
            )}
          </div>
          <div className="min-w-0 sm:text-right">
            {activeEntry.next && (
              <Link
                href={`/post/${getArticlePath(activeEntry.next)}`}
                target={linkTarget}
                data-testid="series-next-link"
                className="group block"
              >
                <div className="text-xs text-vb-ink-muted">下一章</div>
                <div className="mt-0.5 flex min-h-6 items-center gap-1.5 leading-6 text-vb-ink-secondary transition-colors group-hover:text-vb-accent sm:justify-end">
                  {nextChapter.emoji && (
                    <span className="shrink-0 leading-none" aria-hidden="true">
                      {nextChapter.emoji}
                    </span>
                  )}
                  <span className="line-clamp-1 break-words">{nextChapter.text}</span>
                </div>
              </Link>
            )}
          </div>
        </div>
      )}

      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${activeEntry.title} 章节目录`}
          data-testid="series-toc-drawer"
          className="fixed inset-0 z-[120] flex justify-end bg-black/45"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              tocRequestSeqRef.current += 1;
              setDrawerLoading(false);
              setDrawerOpen(false);
            }
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col bg-vb-surface p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-vb-border pb-3">
              <div className="min-w-0">
                <div className="text-xs text-vb-ink-muted">专栏目录</div>
                <h2 className="mt-0.5 truncate text-sm font-semibold text-vb-ink">
                  {activeEntry.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭目录"
                data-testid="series-toc-close-btn"
                onClick={() => {
                  tocRequestSeqRef.current += 1;
                  setDrawerLoading(false);
                  setDrawerOpen(false);
                }}
                className="rounded-md border border-vb-border px-2.5 py-1 text-xs text-vb-ink-secondary hover:text-vb-ink"
              >
                关闭
              </button>
            </div>

            <div className="mt-3 flex-1 overflow-y-auto pr-1">
              {drawerLoading ? (
                <div className="py-8 text-center text-sm text-vb-ink-muted">
                  正在加载目录...
                </div>
              ) : drawerItems.length === 0 ? (
                <div className="py-8 text-center text-sm text-vb-ink-muted">
                  暂无可展示章节
                </div>
              ) : (
                <ol className="space-y-2">
                  {drawerItems.map((item) => {
                    const isCurrent = item.id === props.articleId;
                    return (
                      <li key={item.id}>
                        <Link
                          href={`/post/${getArticlePath(item)}`}
                          target={linkTarget}
                          onClick={() => setDrawerOpen(false)}
                          aria-current={isCurrent ? "page" : undefined}
                          className={`flex items-baseline justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                            isCurrent
                              ? "border-vb-accent bg-vb-accent/10 font-semibold text-vb-accent"
                              : "border-transparent hover:border-vb-border hover:bg-vb-surface-muted/60 text-vb-ink"
                          }`}
                        >
                          <span className="flex min-w-0 items-baseline gap-2">
                            <span className="shrink-0 text-xs text-vb-ink-muted tabular-nums">
                              {String(item.position).padStart(2, "0")}
                            </span>
                            <span className="truncate">{item.title}</span>
                          </span>
                          {item.contentFormat === "html" && (
                            <span className="shrink-0 rounded border border-vb-border px-1.5 py-0.5 text-[11px] text-vb-ink-muted">
                              HTML
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {totalPages > 1 && (
              <div className="mt-3 flex items-center justify-between border-t border-vb-border pt-3 text-xs text-vb-ink-secondary">
                <button
                  type="button"
                  disabled={drawerPage <= 1 || drawerLoading}
                  onClick={() => void loadTocPage(activeEntry.slug, drawerPage - 1)}
                  className="rounded border border-vb-border px-2.5 py-1 disabled:opacity-40"
                >
                  上一页
                </button>
                <span className="tabular-nums">
                  {drawerPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={drawerPage >= totalPages || drawerLoading}
                  onClick={() => void loadTocPage(activeEntry.slug, drawerPage + 1)}
                  className="rounded border border-vb-border px-2.5 py-1 disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
