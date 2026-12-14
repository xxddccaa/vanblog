const activeLocks = new Set<symbol>();
let savedOverflow: string | null = null;
let savedPaddingRight: string | null = null;

const getBodyLayoutWidth = (): number => {
  const rectWidth = document.body.getBoundingClientRect().width;
  return rectWidth > 0 ? rectWidth : document.body.clientWidth;
};

const restoreBodyStyles = (fallbackOverflow = '') => {
  if (typeof document === 'undefined' || !document.body) {
    return;
  }

  document.body.style.overflow = savedOverflow ?? fallbackOverflow;
  document.body.style.paddingRight = savedPaddingRight ?? '';
  savedOverflow = null;
  savedPaddingRight = null;
};

/**
 * Coordinates body scroll locking across overlapping overlays (mobile nav,
 * search modal) so body styles are captured on the first active lock and
 * restored only after the final overlay releases.
 */
export function acquireBodyScrollLock(): () => void {
  if (typeof document === 'undefined' || !document.body) {
    return () => {};
  }

  const token = Symbol('body-scroll-lock');
  if (activeLocks.size === 0) {
    savedOverflow = document.body.style.overflow;
    savedPaddingRight = document.body.style.paddingRight;
    const beforeBodyWidth = getBodyLayoutWidth();

    document.body.style.overflow = 'hidden';

    // Chromium expands documentElement.clientWidth under scrollbar-gutter: stable
    // even when body keeps the exact same width; measure body's layout box to
    // avoid double padding while retaining fallback compensation when unsupported.
    const widthShift = Math.max(0, getBodyLayoutWidth() - beforeBodyWidth);
    if (widthShift > 0) {
      const basePaddingRight =
        Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${basePaddingRight + widthShift}px`;
    }
  }

  activeLocks.add(token);

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    activeLocks.delete(token);

    if (activeLocks.size === 0) {
      restoreBodyStyles();
    }
  };
}

export function resetBodyScrollLocks(fallbackOverflow = ''): void {
  activeLocks.clear();
  restoreBodyStyles(fallbackOverflow);
}
