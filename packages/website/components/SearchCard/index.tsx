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

const SEARCH_DEBOUNCE_MS = 180;

const MATCH_TYPE_LABELS: Record<SearchMatchType, string> = {
  keyword: "关键词",
  semantic: "语义",
  hybrid: "混合",
};

const MATCH_TYPE_CLASSES: Record<SearchMatchType, string> = {
  keyword:
    "bg-gray-100 text-gray-600 dark:bg-gray-700/80 dark:text-gray-300",
  semantic:
    "bg-purple-50 text-purple-700 dark:bg-purple-900/40 dark:text-purple-200",
  hybrid:
    "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200",
};

const isAbortError = (error: unknown) =>
  Boolean(error) &&
  typeof error === "object" &&
  (error as { name?: string }).name === "AbortError";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const getBodyLayoutWidth = () => {
  const rectWidth = document.body.getBoundingClientRect().width;
  return rectWidth > 0 ? rectWidth : document.body.clientWidth;
};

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

  const innerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);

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
    cancelActiveSearch();
    setLoading(false);
    setSemanticExpanding(false);
    setTyping(false);
    props.setVisible(false);
  }, [cancelActiveSearch, props.setVisible]);

  useIsomorphicLayoutEffect(() => {
    if (!props.visible) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const beforeBodyWidth = getBodyLayoutWidth();

    document.body.style.overflow = "hidden";

    // Chromium expands documentElement.clientWidth under scrollbar-gutter: stable
    // even when body keeps the exact same width; measure body's layout box to
    // avoid double padding while retaining fallback compensation when unsupported.
    const widthShift = Math.max(0, getBodyLayoutWidth() - beforeBodyWidth);
    if (widthShift > 0) {
      const basePaddingRight =
        Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${basePaddingRight + widthShift}px`;
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    };
  }, [props.visible]);

  useEffect(() => {
    if (!props.visible) {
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
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cancelActiveSearch, closeModal, props.visible]);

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

      setTyping(true);
      setSearchError(false);
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void runProgressiveSearch(nextValue);
      }, SEARCH_DEBOUNCE_MS);
    },
    [cancelActiveSearch, runProgressiveSearch],
  );

  const handleClear = useCallback(() => {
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
        <p className="mt-1.5 text-sm leading-relaxed text-gray-600 dark:text-dark-400 break-words">
          {item.snippetSegments.map((segment, index) =>
            segment.highlight ? (
              <mark
                key={index}
                className="rounded px-0.5 bg-amber-200/80 text-gray-900 dark:bg-amber-400/30 dark:text-amber-100"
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
      <p className="mt-1.5 text-sm leading-relaxed text-gray-600 dark:text-dark-400 break-words">
        {fallbackText}
      </p>
    );
  };

  const renderResult = () => {
    if (loading) {
      return (
        <div className="mt-16 text-center">
          <div className="text-gray-600 dark:text-dark select-none">搜索中...</div>
        </div>
      );
    }

    if (search.trim() === "") {
      return (
        <div className="mt-16 text-center">
          <div className="text-gray-600 dark:text-dark select-none">请输入并搜索</div>
        </div>
      );
    }

    if (searchError) {
      return (
        <div className="mt-16 text-center">
          <div className="text-gray-600 dark:text-dark select-none">搜索暂时不可用，请稍后重试</div>
        </div>
      );
    }

    if (!results.length) {
      if (semanticExpanding) {
        return (
          <div className="mt-16 text-center">
            <div className="inline-flex items-center gap-2 text-gray-600 dark:text-dark select-none">
              <span className="inline-block h-2 w-2 rounded-full bg-purple-500 animate-pulse" />
              <span>语义扩展中…</span>
            </div>
          </div>
        );
      }
      return (
        <div className="mt-16 text-center">
          <div className="text-gray-600 dark:text-dark select-none">
            {typing ? "输入中" : "暂无结果"}
          </div>
        </div>
      );
    }

    return (
      <div>
        {semanticExpanding && (
          <div className="mb-2 flex items-center gap-1.5 px-2 text-xs text-gray-500 dark:text-dark-400 select-none">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-purple-500 animate-pulse" />
            <span>语义扩展中…</span>
          </div>
        )}
        <div className="space-y-2">
          {results.map((item) => {
            const categories = getArticleCategories(item);
            const dateText = dayjs(item.createdAt).isValid()
              ? dayjs(item.createdAt).format("YYYY-MM-DD")
              : "";
            const isMoment = item.type === "moment";
            const matchBadgeLabel = isMoment
              ? "动态"
              : item.matchType
                ? MATCH_TYPE_LABELS[item.matchType]
                : "";
            const matchBadgeClass = isMoment
              ? "bg-amber-50 text-amber-700 dark:bg-amber-900/40 dark:text-amber-200"
              : item.matchType
                ? MATCH_TYPE_CLASSES[item.matchType]
                : "";

            return (
              <Link
                key={`${item.type || "article"}-${item.id}-${item.headingAnchor || ""}`}
                href={getSearchResultHref(item)}
                target={getTarget(props.openArticleLinksInNewWindow)}
                onClick={closeModal}
                className="block rounded-lg border-b border-dashed border-gray-200 px-2 py-2.5 transition-colors hover:border-gray-400 hover:bg-gray-50/80 dark:border-dark-2 dark:hover:border-nav-dark-light dark:hover:bg-dark-light/40"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {dateText && (
                    <span className="shrink-0 text-xs text-gray-400 dark:text-dark-400">
                      {dateText}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 text-base font-medium text-gray-800 dark:text-dark break-words">
                    {item.title}
                  </span>
                  {item.heading && (
                    <span className="inline-flex max-w-full items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-700/80 dark:text-slate-200 break-all">
                      # {item.heading}
                    </span>
                  )}
                  {categories.slice(0, 2).map((category) => (
                    <span
                      key={`${item.id}-${category}`}
                      className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-600 dark:bg-gray-700 dark:text-dark-light"
                    >
                      {category}
                    </span>
                  ))}
                  {matchBadgeLabel && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${matchBadgeClass}`}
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
      className="fixed w-full h-full top-0 left-0 right-0 bottom-0 justify-center items-center flex px-3 overscroll-contain"
      style={{
        zIndex: 100,
        backgroundColor: "rgba(0,0,0,0.4)",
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
        className="vb-surface-card w-full max-w-3xl xl:max-w-4xl p-4 rounded-xl card-shadow dark:card-shadow-dark transition-all"
        style={{
          minHeight: "280px",
          minWidth: 320,
          transform: props.visible ? "scale(100%)" : "scale(0)",
        }}
        onTransitionEnd={() => {
          if (props.visible) {
            inputRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        <div className="flex items-center dark:text-dark text-gray-600">
          <svg
            viewBox="0 0 1024 1024"
            version="1.1"
            xmlns="http://www.w3.org/2000/svg"
            p-id="2305"
            width="24"
            height="24"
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
            onChange={(ev) => handleSearchChange(ev.currentTarget.value)}
            placeholder="搜索内容"
            className="w-full ml-2 text-base"
            style={{
              height: 32,
              appearance: "none",
              border: "none",
              outline: "medium",
              backgroundColor: "inherit",
            }}
          />

          <button
            type="button"
            aria-label="清空搜索"
            className="transition-all transform hover:scale-125 text-gray-600 dark:text-dark bg-transparent border-0 p-0"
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
        <hr className="my-2 dark:border-hr-dark" />
        <div
          className="dark:text-dark overscroll-contain"
          style={{ maxHeight: 400, overflowY: "auto" }}
        >
          {renderResult()}
        </div>
      </div>
    </div>
  );
}
