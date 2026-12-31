import dayjs from "dayjs";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getSearchResultHref,
  searchPublicArticles,
  type SearchMatchType,
  type SearchResultItem,
} from "../../api/search";
import { getArticleCategories } from "../../types/article";
import KeyCard from "../KeyCard";
import { getTarget } from "../Link/tools";
import { acquireBodyScrollLock } from "../../utils/bodyScrollLock";

const SEARCH_DEBOUNCE_MS = 180;
const SEARCH_MAX_QUERY_LENGTH = 200;

const MATCH_TYPE_LABELS: Record<SearchMatchType, string> = {
  keyword: "关键词",
  semantic: "语义",
  hybrid: "混合",
};

const MATCH_TYPE_CLASSES: Record<SearchMatchType, string> = {
  keyword: "bg-vb-surface-muted text-vb-ink-secondary",
  semantic: "bg-vb-accent-soft text-vb-accent",
  hybrid: "bg-vb-surface-muted text-vb-ink",
};

const isAbortError = (error: unknown) =>
  Boolean(error) &&
  typeof error === "object" &&
  (error as { name?: string }).name === "AbortError";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export default function SearchCard(props: {
  visible: boolean;
  setVisible: (v: boolean) => void;
  openArticleLinksInNewWindow: boolean;
}) {
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [semanticExpanding, setSemanticExpanding] = useState(false);
  const [typing, setTyping] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const innerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultLinkRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const isComposingRef = useRef(false);

  const cancelActiveSearch = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    generationRef.current += 1;
  }, []);

  const closeModal = useCallback(() => {
    isComposingRef.current = false;
    cancelActiveSearch();
    setLoading(false);
    setSemanticExpanding(false);
    setTyping(false);
    setActiveIndex(-1);
    props.setVisible(false);
  }, [cancelActiveSearch, props.setVisible]);

  useEffect(() => {
    setActiveIndex(-1);
    resultLinkRefs.current = [];
  }, [results, props.visible]);

  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }
    const targetEl = resultLinkRefs.current[activeIndex];
    if (targetEl && typeof targetEl.scrollIntoView === "function") {
      targetEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  useIsomorphicLayoutEffect(() => {
    if (!props.visible) {
      return;
    }

    return acquireBodyScrollLock();
  }, [props.visible]);

  useEffect(() => {
    if (!props.visible) {
      isComposingRef.current = false;
      cancelActiveSearch();
      setLoading(false);
      setSemanticExpanding(false);
      setTyping(false);
      return;
    }

    inputRef.current?.focus({ preventScroll: true });

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeModal();
        return;
      }
      if (ev.isComposing || isComposingRef.current || results.length === 0) {
        return;
      }
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        setActiveIndex((prev) => (prev + 1) % results.length);
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      } else if (ev.key === "Enter" && activeIndex >= 0 && activeIndex < results.length) {
        ev.preventDefault();
        resultLinkRefs.current[activeIndex]?.click();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeIndex, cancelActiveSearch, closeModal, props.visible, results.length]);

  useEffect(() => {
    return () => {
      cancelActiveSearch();
    };
  }, [cancelActiveSearch]);

  const runProgressiveSearch = useCallback(
    async (rawQuery: string) => {
      const normalized = rawQuery.trim();
      if (!normalized) {
        setResults([]);
        setLoading(false);
        setSemanticExpanding(false);
        setTyping(false);
        setSearchError(false);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const generation = ++generationRef.current;

      setTyping(false);
      setSearchError(false);
      setSemanticExpanding(false);
      setLoading(true);

      try {
        const keywordResponse = await searchPublicArticles(normalized, {
          mode: "keyword",
          signal: controller.signal,
        });

        if (controller.signal.aborted || generation !== generationRef.current) {
          return;
        }

        setResults(keywordResponse.data);
        setLoading(false);

        if (keywordResponse.semanticEnabled && keywordResponse.pgvectorAvailable) {
          setSemanticExpanding(true);
          try {
            const hybridResponse = await searchPublicArticles(normalized, {
              mode: "hybrid",
              signal: controller.signal,
            });
            if (controller.signal.aborted || generation !== generationRef.current) {
              return;
            }
            setResults(hybridResponse.data);
          } catch (err) {
            if (isAbortError(err) || controller.signal.aborted || generation !== generationRef.current) {
              return;
            }
            if (keywordResponse.data.length === 0) {
              setSearchError(true);
            }
          } finally {
            if (generation === generationRef.current && !controller.signal.aborted) {
              setSemanticExpanding(false);
            }
          }
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted || generation !== generationRef.current) {
          return;
        }
        setResults([]);
        setLoading(false);
        setSemanticExpanding(false);
        setSearchError(true);
      }
    },
    [],
  );

  const handleSearchChange = useCallback(
    (nextValue: string) => {
      setSearch(nextValue);
      cancelActiveSearch();

      if (!nextValue.trim()) {
        setResults([]);
        setLoading(false);
        setSemanticExpanding(false);
        setTyping(false);
        setSearchError(false);
        return;
      }

      if (isComposingRef.current) {
        setTyping(true);
        setSearchError(false);
        return;
      }

      setTyping(true);
      setSearchError(false);
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void runProgressiveSearch(nextValue);
      }, SEARCH_DEBOUNCE_MS);
    },
    [cancelActiveSearch, runProgressiveSearch],
  );

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true;
    cancelActiveSearch();
  }, [cancelActiveSearch]);

  const handleCompositionEnd = useCallback(
    (nextValue: string) => {
      isComposingRef.current = false;
      handleSearchChange(nextValue);
    },
    [handleSearchChange],
  );

  const handleClear = useCallback(() => {
    isComposingRef.current = false;
    cancelActiveSearch();
    setSearch("");
    setResults([]);
    setLoading(false);
    setSemanticExpanding(false);
    setTyping(false);
    setSearchError(false);
    inputRef.current?.focus({ preventScroll: true });
  }, [cancelActiveSearch]);

  const showClear = useMemo(() => search.trim() !== "", [search]);

  const renderSnippet = (item: SearchResultItem) => {
    if (Array.isArray(item.snippetSegments) && item.snippetSegments.length > 0) {
      return (
        <p className="mt-1.5 text-[13px] leading-relaxed text-vb-ink-secondary break-words">
          {item.snippetSegments.map((segment, index) =>
            segment.highlight ? (
              <mark
                key={index}
                className="rounded-vb-sm px-0.5 bg-vb-accent-soft text-vb-ink"
              >
                {segment.text}
              </mark>
            ) : (
              <span key={index}>{segment.text}</span>
            ),
          )}
        </p>
      );
    }

    const fallbackText = item.snippet || item.preview;
    if (!fallbackText) {
      return null;
    }

    return (
      <p className="mt-1.5 text-[13px] leading-relaxed text-vb-ink-secondary break-words">
        {fallbackText}
      </p>
    );
  };

  const renderResult = () => {
    if (loading) {
      return (
        <div className="mt-16 text-center">
          <div className="text-sm text-vb-ink-secondary select-none">搜索中...</div>
        </div>
      );
    }

    if (search.trim() === "") {
      return (
        <div className="mt-16 text-center">
          <div className="text-sm text-vb-ink-secondary select-none">请输入并搜索</div>
        </div>
      );
    }

    if (searchError) {
      return (
        <div className="mt-16 text-center">
          <div className="text-sm text-vb-ink-secondary select-none">搜索暂时不可用，请稍后重试</div>
        </div>
      );
    }

    if (!results.length) {
      if (semanticExpanding) {
        return (
          <div className="mt-16 text-center">
            <div className="inline-flex items-center gap-2 text-sm text-vb-ink-secondary select-none">
              <span className="inline-block h-2 w-2 rounded-vb-pill bg-vb-accent animate-pulse" />
              <span>语义扩展中…</span>
            </div>
          </div>
        );
      }
      return (
        <div className="mt-16 text-center">
          <div className="text-sm text-vb-ink-secondary select-none">
            {typing ? "输入中" : "暂无结果"}
          </div>
        </div>
      );
    }

    return (
      <div>
        {semanticExpanding && (
          <div className="mb-2 flex items-center gap-1.5 px-2 text-xs text-vb-ink-muted select-none">
            <span className="inline-block h-1.5 w-1.5 rounded-vb-pill bg-vb-accent animate-pulse" />
            <span>语义扩展中…</span>
          </div>
        )}
        <div className="space-y-2" role="listbox" aria-label="搜索结果">
          {results.map((item, index) => {
            const categories = getArticleCategories(item);
            const dateText = dayjs(item.createdAt).isValid()
              ? dayjs(item.createdAt).format("YYYY-MM-DD")
              : "";
            const isMoment = item.type === "moment";
            const isActive = index === activeIndex;
            const matchBadgeLabel = isMoment
              ? "动态"
              : item.matchType
                ? MATCH_TYPE_LABELS[item.matchType]
                : "";
            const matchBadgeClass = isMoment
              ? "bg-vb-accent-soft text-vb-accent"
              : item.matchType
                ? MATCH_TYPE_CLASSES[item.matchType]
                : "";

            return (
              <Link
                key={`${item.type || "article"}-${item.id}-${item.headingAnchor || ""}`}
                ref={(el: HTMLAnchorElement | null) => {
                  resultLinkRefs.current[index] = el;
                }}
                href={getSearchResultHref(item)}
                target={getTarget(props.openArticleLinksInNewWindow)}
                onClick={closeModal}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
                aria-selected={isActive}
                data-active={isActive ? "true" : undefined}
                className={`block rounded-vb-md border-b border-dashed px-2 py-2.5 transition-colors hover:border-vb-border-strong hover:bg-vb-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent ${
                  isActive
                    ? "border-vb-accent/50 bg-vb-surface-muted ring-1 ring-vb-accent/40"
                    : "border-vb-border"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {dateText && (
                    <span className="shrink-0 text-xs text-vb-ink-muted">
                      {dateText}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 text-sm font-medium text-vb-ink break-words">
                    {item.title}
                  </span>
                  {item.heading && (
                    <span className="inline-flex max-w-full items-center rounded-vb-pill bg-vb-surface-muted px-2 py-0.5 text-xs text-vb-ink-secondary break-all">
                      # {item.heading}
                    </span>
                  )}
                  {categories.slice(0, 2).map((category) => (
                    <span
                      key={`${item.id}-${category}`}
                      className="rounded-vb-pill bg-vb-accent-soft px-2 py-0.5 text-xs text-vb-accent"
                    >
                      {category}
                    </span>
                  ))}
                  {matchBadgeLabel && (
                    <span
                      className={`rounded-vb-pill px-2 py-0.5 text-xs ${matchBadgeClass}`}
                    >
                      {matchBadgeLabel}
                    </span>
                  )}
                </div>
                {renderSnippet(item)}
              </Link>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed w-full h-full top-0 left-0 right-0 bottom-0 justify-center items-center flex px-3 overscroll-contain bg-vb-bg/80 backdrop-blur-sm"
      style={{
        zIndex: 100,
        visibility: props.visible ? "visible" : "hidden",
      }}
      onClick={(ev) => {
        if (innerRef.current && !innerRef.current.contains(ev.target as Node)) {
          closeModal();
        }
      }}
    >
      <div
        ref={innerRef}
        role="dialog"
        aria-modal="true"
        aria-label="站内搜索"
        className="vb-surface-card w-full max-w-3xl xl:max-w-4xl p-4 rounded-vb-md border border-vb-border shadow-vb-card transition-all"
        style={{
          minHeight: "280px",
          transform: props.visible ? "scale(100%)" : "scale(0)",
        }}
        onTransitionEnd={() => {
          if (props.visible) {
            inputRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        <div className="flex items-center text-vb-ink-secondary">
          <svg
            viewBox="0 0 1024 1024"
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            p-id="2305"
            width="18"
            height="18"
            fill="currentColor"
            className="shrink-0"
          >
            <path
              d="M789.804097 737.772047 742.865042 784.699846 898.765741 940.600545 945.704796 893.672746Z"
              p-id="2306"
            />
            <path
              d="M456.92259 82.893942c-209.311143 0-379.582131 170.282245-379.582131 379.582131s170.270988 379.570875 379.582131 379.570875c209.287607 0 379.558595-170.270988 379.558595-379.570875S666.210197 82.893942 456.92259 82.893942zM770.128989 462.477097c0 172.721807-140.508127 313.229934-313.206398 313.229934-172.720783 0-313.229934-140.508127-313.229934-313.229934s140.508127-313.229934 313.229934-313.229934C629.620861 149.247162 770.128989 289.75529 770.128989 462.477097z"
              p-id="2307"
            />
          </svg>
          <input
            ref={inputRef}
            value={search}
            maxLength={SEARCH_MAX_QUERY_LENGTH}
            onChange={(ev) => handleSearchChange(ev.currentTarget.value)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={(ev) => handleCompositionEnd(ev.currentTarget.value)}
            placeholder="搜索内容"
            aria-label="搜索内容"
            className="w-full ml-2 rounded-vb-sm text-sm text-vb-ink placeholder:text-vb-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
            style={{
              height: 32,
              appearance: "none",
              border: "none",
              backgroundColor: "inherit",
            }}
          />

          <button
            type="button"
            aria-label="清空搜索"
            className="rounded-vb-sm border-0 bg-transparent p-0 text-vb-ink-secondary transition-all transform hover:scale-125 hover:text-vb-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
            style={{
              visibility: showClear ? "visible" : "hidden",
            }}
            onClick={handleClear}
          >
            <svg
              viewBox="0 0 1024 1024"
              version="1.1"
              xmlns="http://www.w3.org/2000/svg"
              fill="currentColor"
              p-id="2258"
              width="20"
              height="20"
              className="cursor-pointer"
            >
              <path
                d="M512 39.384615C250.092308 39.384615 39.384615 250.092308 39.384615 512s210.707692 472.615385 472.615385 472.615385 472.615385-210.707692 472.615385-472.615385S773.907692 39.384615 512 39.384615z m96.492308 488.369231l153.6 153.6c7.876923 7.876923 7.876923 19.692308 0 27.569231l-55.138462 55.138461c-7.876923 7.876923-19.692308 7.876923-27.569231 0L525.784615 610.461538c-7.876923-7.876923-19.692308-7.876923-27.56923 0l-153.6 153.6c-7.876923 7.876923-19.692308 7.876923-27.569231 0L261.907692 708.923077c-7.876923-7.876923-7.876923-19.692308 0-27.569231l153.6-153.6c7.876923-7.876923 7.876923-19.692308 0-27.569231l-155.56923-155.56923c-7.876923-7.876923-7.876923-19.692308 0-27.569231l55.138461-55.138462c7.876923-7.876923 19.692308-7.876923 27.569231 0l155.569231 155.569231c7.876923 7.876923 19.692308 7.876923 27.56923 0l153.6-153.6c7.876923-7.876923 19.692308-7.876923 27.569231 0l55.138462 55.138462c7.876923 7.876923 7.876923 19.692308 0 27.56923l-153.6 153.6c-5.907692 7.876923-5.907692 19.692308 0 27.569231z"
                p-id="2259"
              />
            </svg>
          </button>
          <KeyCard type="esc" />
        </div>
        <hr className="my-2 border-vb-border" />
        <div
          className="text-vb-ink overscroll-contain"
          style={{ maxHeight: 400, overflowY: "auto" }}
        >
          {renderResult()}
        </div>
        <div className="mt-2 hidden items-center justify-end gap-3 border-t border-vb-border pt-2 text-[11px] text-vb-ink-muted select-none sm:flex">
          <span>↑↓ 选择</span>
          <span>Enter 打开</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
