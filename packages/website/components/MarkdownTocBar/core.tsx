import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import throttle from "lodash/throttle";
import { getEl, type NavItem } from "./dom";
import { scrollTo } from "../../utils/scroll";

interface TooltipState {
  text: string;
  top: number;
  left: number;
  placement: "left" | "right";
  maxWidth: number;
}

export default function (props: {
  items: NavItem[];
  headingOffset: number;
  mobile?: boolean;
  flat?: boolean;
  onSelectHeading?: () => void;
}) {
  const { items } = props;
  const [currIndex, setCurrIndex] = useState(-1);
  const currIndexRef = useRef(-1);
  const headingElementsRef = useRef<Map<number, HTMLElement>>(new Map());
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [tooltipReady, setTooltipReady] = useState(false);

  useEffect(() => {
    currIndexRef.current = -1;
    headingElementsRef.current.clear();
    setCurrIndex(-1);
  }, [items]);

  const resolveHeadingElement = (each: NavItem): HTMLElement | null => {
    const cached = headingElementsRef.current.get(each.index);
    if (cached && cached.isConnected) {
      return cached;
    }
    const found = getEl(each, items) as HTMLElement | null;
    if (found) {
      headingElementsRef.current.set(each.index, found);
    }
    return found;
  };

  const updateHash = (hash: string) => {
    if (hash) {
      window.history.replaceState(null, "", `#${hash}`);
    }
  };

  const handleScroll = useMemo(
    () =>
      throttle(() => {
        if (!items.length) {
          return;
        }

        const scrollTop =
          window.pageYOffset ||
          document.documentElement.scrollTop ||
          document.body.scrollTop ||
          0;

        let top = items[0];
        let lastMin = Number.POSITIVE_INFINITY;

        for (const each of items) {
          const el = resolveHeadingElement(each);
          if (!el) {
            continue;
          }

          const distance = Math.abs(scrollTop + props.headingOffset - el.offsetTop);
          if (distance <= lastMin) {
            lastMin = distance;
            top = each;
          }
        }

        if (currIndexRef.current !== top.index) {
          currIndexRef.current = top.index;
          setCurrIndex(top.index);

          if (!props.mobile) {
            updateHash(top.text);
          }
        }
      }, props.mobile ? 180 : 120),
    [items, props.headingOffset, props.mobile]
  );

  
  useEffect(() => {
    updateTocScrollbar();
  }, [currIndex, props.headingOffset]);

  const updateTocScrollbar = () => {
    const el = document.querySelector(
      "#toc-container > div > div.markdown-navigation > .title-anchor.active"
    ) as HTMLElement;

    const container = document.querySelector("#toc-container");
    if (el && container) {
      let to = (el as any)?.offsetTop;
      if (to <= props.headingOffset) {
        to = 0;
      } else {
        to = to - 100;
      }
      scrollTo(container, {
        top: to,
        behavior: "smooth",
      });
    }
    // console.log(el?.offsetTop);
  };

  //TODO 逻辑完善的 hash 更新
  useEffect(() => {
    const shouldTrackScroll =
      props.mobile || window.matchMedia("(min-width: 1024px)").matches;

    if (!shouldTrackScroll) {
      return;
    }

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      handleScroll.cancel();
    };
  }, [handleScroll]);

  // 悬停时，仅当标题被省略号截断（scrollWidth > clientWidth）才浮出完整内容。
  // 移动端已换行显示全文，无需 tooltip。
  const showTooltip = (e: React.SyntheticEvent<HTMLElement>, text: string) => {
    if (props.mobile && props.flat) {
    return (
      <div className="markdown-navigation" style={{ position: "relative" }}>
        {res}
      </div>
    );
  }

  if (props.mobile) {
      return;
    }
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const gap = 8;
    // TOC 侧栏恒在页面右侧，tooltip 默认朝右侧空白区弹出，避免遮挡左侧正文；
    // 仅当右侧空间实在不足、而左侧更宽时才回退到左侧。
    const spaceRight = window.innerWidth - rect.right;
    const spaceLeft = rect.left;
    const placement: "left" | "right" =
      spaceRight < 120 && spaceLeft > spaceRight ? "left" : "right";
    // 按弹出方向的实际可用空间收窄，避免超出视口横向溢出；上限 22rem(352px)。
    const avail = (placement === "right" ? spaceRight : spaceLeft) - gap - 8;
    const maxWidth = Math.max(120, Math.min(352, avail));
    setTooltip({
      text,
      top: rect.top + rect.height / 2,
      left: placement === "right" ? rect.right + gap : rect.left - gap,
      placement,
      maxWidth,
    });
    setTooltipReady(false);
    // 下一帧再置为可见，触发淡入过渡
    requestAnimationFrame(() => setTooltipReady(true));
  };

  const hideTooltip = () => {
    setTooltipReady(false);
    setTooltip(null);
  };

  const scrollToHeading = (each: NavItem) => {
    hideTooltip();
    const el: any = getEl(each, items);

    if (el) {
      let to = el.offsetTop - props.headingOffset;
      if (to <= 100) {
        to = 0;
      }
      scrollTo(window, { top: to, easing: "ease-in-out", duration: 800 });
    }
    props.onSelectHeading?.();
  };

  const res: React.ReactElement[] = [];
  for (const each of items) {
    const isActive = currIndex == each.index;
    const cls = `title-anchor title-level${each.level} ${
      isActive ? "active" : ""
    }`;
    res.push(
      <button
        key={each.index}
        type="button"
        className={cls}
        aria-current={isActive ? "location" : undefined}
        onMouseEnter={(e) => showTooltip(e, each.text)}
        onMouseLeave={hideTooltip}
        onFocus={(e) => showTooltip(e, each.text)}
        onBlur={hideTooltip}
        onClick={() => scrollToHeading(each)}
      >
        {each.text}
      </button>
    );
  }

  if (props.mobile && props.flat) {
    return (
      <div className="markdown-navigation" style={{ position: "relative" }}>
        {res}
      </div>
    );
  }

  if (props.mobile) {
    return (
      <>
        <details className="toc-mobile-details group rounded-vb-md border border-vb-border bg-vb-surface-muted/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-vb-md px-3 py-2 text-sm font-medium text-vb-ink transition-colors hover:bg-vb-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent [&::-webkit-details-marker]:hidden">
            <span>文章目录 · {items.length} 节</span>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4 shrink-0 text-vb-ink-muted transition-transform group-open:rotate-180"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </summary>
          <div className="border-t border-vb-border px-3 pb-2 pt-1">
            <div className="markdown-navigation" style={{ position: "relative" }}>
              {res}
            </div>
          </div>
        </details>
        <div style={{ marginBottom: 10, marginTop: -2 }} />
      </>
    );
  }

  return (
    <>
      <div className="relative" style={{ position: "relative" }}>
        <button
          type="button"
          aria-label="目录，点击返回顶部"
          className="mt-4 block w-full cursor-pointer border-0 bg-transparent text-center text-base font-medium text-vb-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vb-accent"
          onClick={() => {
            scrollTo(window, {
              top: 0,
              easing: "ease-in-out",
              duration: 800,
            });
          }}
        >
          目录
        </button>

        <div className="markdown-navigation" style={{ position: "relative" }}>
          {res}
        </div>
        <div style={{ marginBottom: 10, marginTop: -2 }} />
      </div>
      {tooltip && typeof document !== "undefined"
        ? createPortal(
            <div
              className={`toc-tooltip toc-tooltip-${tooltip.placement}${
                tooltipReady ? " toc-tooltip-visible" : ""
              }`}
              style={{
                top: tooltip.top,
                left: tooltip.left,
                maxWidth: tooltip.maxWidth,
                transform:
                  tooltip.placement === "right"
                    ? "translateY(-50%)"
                    : "translate(-100%, -50%)",
              }}
            >
              {tooltip.text}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
