import { history } from '@umijs/max';
import { useEffect } from 'react';

export interface SiderIndicatorRect {
  top: number;
  height: number;
}

const SIDER_SELECTOR = '.ant-pro-sider';
const MENU_ROOT_SELECTOR = '.ant-pro-sider .ant-pro-sider-menu';
const INDICATOR_CLASS = 'admin-sider-sliding-indicator';
const PILL_CLASS = 'admin-sider-sliding-pill';
const HAS_INDICATOR_CLASS = 'admin-sider-has-indicator';
const ANIMATED_CLASS = 'is-animated';
const VISIBLE_CLASS = 'is-visible';
const COLLAPSED_POPUP_ACTIVE_CLASS = 'admin-sider-collapsed';

const setClassIfChanged = (el: Element, className: string, shouldHave: boolean): boolean => {
  const currentlyHas = el.classList.contains(className);
  if (currentlyHas === shouldHave) {
    return false;
  }
  if (shouldHave) {
    el.classList.add(className);
  } else {
    el.classList.remove(className);
  }
  return true;
};

const isElementVisible = (el: HTMLElement | null): el is HTMLElement => {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  if (rect.height > 0 && rect.width > 0) return true;
  return el.offsetHeight > 0 && el.offsetWidth > 0;
};

/**
 * Resolves the target highlight bar geometry relative to the scroll/indicator container
 * (defaults to `menuRoot` when no outer wrapper is passed).
 */
export const resolveActiveIndicatorRect = (
  menuRoot: HTMLElement,
  container: HTMLElement = menuRoot,
): SiderIndicatorRect | null => {
  const selectedLeaf = menuRoot.querySelector<HTMLElement>('.ant-menu-item-selected');
  const closedSubmenuTitle = menuRoot.querySelector<HTMLElement>(
    '.ant-menu-submenu-selected:not(.ant-menu-submenu-open) > .ant-menu-submenu-title',
  );
  const anySubmenuTitle = menuRoot.querySelector<HTMLElement>(
    '.ant-menu-submenu-selected > .ant-menu-submenu-title',
  );

  const target = isElementVisible(selectedLeaf)
    ? selectedLeaf
    : isElementVisible(closedSubmenuTitle)
      ? closedSubmenuTitle
      : isElementVisible(anySubmenuTitle)
        ? anySubmenuTitle
        : null;

  if (!target) {
    return null;
  }

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();

  if (targetRect.height > 0) {
    return {
      top: Math.round((targetRect.top - containerRect.top + container.scrollTop) * 10) / 10,
      height: Math.round(targetRect.height * 10) / 10,
    };
  }

  if (target.offsetHeight > 0) {
    return {
      top: target.offsetTop,
      height: target.offsetHeight,
    };
  }

  return null;
};

const ensureIndicatorElement = (
  container: HTMLElement,
): { indicator: HTMLElement; didSetRelative: boolean } => {
  let didSetRelative = false;
  if (window.getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
    didSetRelative = true;
  }
  let indicator = container.querySelector<HTMLElement>(`:scope > .${INDICATOR_CLASS}`);
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.className = INDICATOR_CLASS;
    indicator.setAttribute('aria-hidden', 'true');
    const pill = document.createElement('span');
    pill.className = PILL_CLASS;
    indicator.appendChild(pill);
    container.prepend(indicator);
  }
  return { indicator, didSetRelative };
};

export default function AdminSiderEnhancer() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    let menuRoot: HTMLElement | null = null;
    let containerEl: HTMLElement | null = null;
    let containerSetRelative = false;
    let siderEl: HTMLElement | null = null;
    let menuObserver: MutationObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let rafId: number | null = null;
    let settleTimers: number[] = [];
    let hasPositioned = false;

    const cleanupContainer = (targetContainer: HTMLElement | null, resetPosition: boolean) => {
      if (!targetContainer) return;
      targetContainer.querySelector(`:scope > .${INDICATOR_CLASS}`)?.remove();
      if (resetPosition && targetContainer.style.position === 'relative') {
        targetContainer.style.removeProperty('position');
      }
    };

    const clearSettleTimers = () => {
      settleTimers.forEach((id) => window.clearTimeout(id));
      settleTimers = [];
    };

    const updateCollapsedState = () => {
      if (!siderEl || !menuRoot) return;
      const collapsed =
        siderEl.classList.contains('ant-pro-sider-collapsed') ||
        siderEl.classList.contains('ant-layout-sider-collapsed') ||
        menuRoot.classList.contains('ant-menu-inline-collapsed');
      setClassIfChanged(menuRoot, COLLAPSED_POPUP_ACTIVE_CLASS, collapsed);
    };

    let bindMenu = () => false;

    const syncIndicator = () => {
      if (document.body.classList.contains('admin-sider-measuring')) {
        return;
      }
      if (!menuRoot || !menuRoot.isConnected || !containerEl || !containerEl.isConnected) {
        bindMenu();
      }
      if (!menuRoot || !containerEl) {
        return;
      }
      updateCollapsedState();
      const { indicator, didSetRelative } = ensureIndicatorElement(containerEl);
      if (didSetRelative) {
        containerSetRelative = true;
      }
      const rect = resolveActiveIndicatorRect(menuRoot, containerEl);

      if (!rect) {
        setClassIfChanged(indicator, VISIBLE_CLASS, false);
        setClassIfChanged(menuRoot, HAS_INDICATOR_CLASS, false);
        menuObserver?.takeRecords();
        return;
      }

      const nextTransform = `translate3d(0, ${rect.top}px, 0)`;
      const nextHeight = `${rect.height}px`;
      if (indicator.style.transform !== nextTransform) {
        indicator.style.transform = nextTransform;
      }
      if (indicator.style.height !== nextHeight) {
        indicator.style.height = nextHeight;
      }
      setClassIfChanged(indicator, VISIBLE_CLASS, true);
      setClassIfChanged(menuRoot, HAS_INDICATOR_CLASS, true);

      // Snap cleanly on initial mount so the highlight does not sweep down from y=0.
      if (!hasPositioned) {
        hasPositioned = true;
        window.requestAnimationFrame(() => {
          setClassIfChanged(indicator, ANIMATED_CLASS, true);
          menuObserver?.takeRecords();
        });
      } else {
        setClassIfChanged(indicator, ANIMATED_CLASS, true);
      }
      menuObserver?.takeRecords();
    };

    const scheduleSync = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncIndicator();
      });
    };

    const scheduleSettledSync = () => {
      scheduleSync();
      clearSettleTimers();
      // Re-measure across AntD submenu CSS height transitions (~200-260ms).
      settleTimers = [80, 180, 280, 500].map((delay) => window.setTimeout(syncIndicator, delay));
    };

    const unlistenHistory =
      typeof history?.listen === 'function' ? history.listen(() => scheduleSettledSync()) : null;

    const handleTransitionEnd = (event: TransitionEvent) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.classList.contains('ant-menu-sub') ||
          event.target.classList.contains('ant-pro-sider'))
      ) {
        scheduleSync();
      }
    };

    const handleCollapsedSubmenuClick = (event: MouseEvent) => {
      if (!menuRoot?.classList.contains('ant-menu-inline-collapsed')) return;
      const target = event.target instanceof Element ? event.target.closest('.ant-menu-submenu-title') : null;
      if (target instanceof HTMLElement && !target.closest('.ant-menu-submenu-open')) {
        // React synthesizes onMouseEnter from mouseover/mouseout; mouseenter alone is ignored by rc-menu.
        target.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            relatedTarget: document.body,
          }),
        );
      }
    };

    bindMenu = () => {
      const nextMenuRoot = document.querySelector<HTMLElement>(MENU_ROOT_SELECTOR);
      const nextSiderEl = document.querySelector<HTMLElement>(SIDER_SELECTOR);
      const nextContainerEl = nextMenuRoot?.parentElement ?? nextMenuRoot;
      if (!nextMenuRoot || !nextContainerEl) {
        return false;
      }
      if (nextMenuRoot === menuRoot && nextContainerEl === containerEl) {
        scheduleSync();
        return true;
      }

      menuObserver?.disconnect();
      resizeObserver?.disconnect();
      if (menuRoot) {
        menuRoot.removeEventListener('transitionend', handleTransitionEnd);
        menuRoot.removeEventListener('click', handleCollapsedSubmenuClick);
        menuRoot.classList.remove(HAS_INDICATOR_CLASS, COLLAPSED_POPUP_ACTIVE_CLASS);
      }
      if (containerEl && containerEl !== nextContainerEl) {
        cleanupContainer(containerEl, containerSetRelative);
        containerSetRelative = false;
      }
      if (siderEl) {
        siderEl.removeEventListener('transitionend', handleTransitionEnd);
      }

      menuRoot = nextMenuRoot;
      containerEl = nextContainerEl;
      if (containerEl) {
        containerSetRelative = false;
      }
      siderEl = nextSiderEl;
      hasPositioned = false;

      menuObserver = new MutationObserver((mutations) => {
        const hasMenuMutation = mutations.some((mutation) => {
          const target = mutation.target;
          return !(target instanceof Element && target.closest(`.${INDICATOR_CLASS}`));
        });
        if (hasMenuMutation) {
          scheduleSettledSync();
        }
      });
      menuObserver.observe(menuRoot, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      });

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          scheduleSync();
        });
        resizeObserver.observe(menuRoot);
        if (siderEl) {
          resizeObserver.observe(siderEl);
        }
      }

      menuRoot.addEventListener('transitionend', handleTransitionEnd);
      menuRoot.addEventListener('click', handleCollapsedSubmenuClick);
      if (siderEl) {
        siderEl.addEventListener('transitionend', handleTransitionEnd);
      }

      scheduleSettledSync();
      return true;
    };

    const rootObserver = new MutationObserver(() => {
      if (!menuRoot || !menuRoot.isConnected) {
        bindMenu();
      }
    });
    rootObserver.observe(document.body, { childList: true, subtree: true });
    bindMenu();

    return () => {
      rootObserver.disconnect();
      menuObserver?.disconnect();
      resizeObserver?.disconnect();
      clearSettleTimers();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (menuRoot) {
        menuRoot.removeEventListener('transitionend', handleTransitionEnd);
        menuRoot.removeEventListener('click', handleCollapsedSubmenuClick);
        menuRoot.classList.remove(HAS_INDICATOR_CLASS, COLLAPSED_POPUP_ACTIVE_CLASS);
      }
      if (containerEl) {
        cleanupContainer(containerEl, containerSetRelative);
        containerSetRelative = false;
      }
      if (siderEl) {
        siderEl.removeEventListener('transitionend', handleTransitionEnd);
      }
      if (typeof unlistenHistory === 'function') {
        unlistenHistory();
      }
    };
  }, []);

  return null;
}
