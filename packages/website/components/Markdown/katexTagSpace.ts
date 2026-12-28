export const KATEX_TAG_SPACE_VAR = '--vb-katex-tag-space';
const TAG_GAP_EM = 0.5;
const FALLBACK_FONT_SIZE_PX = 16;

function findDirectChildByClass(parent: HTMLElement, className: string): HTMLElement | null {
  for (const child of Array.from(parent.children)) {
    if (child instanceof HTMLElement && child.classList.contains(className)) {
      return child;
    }
  }
  return null;
}

export function syncKatexTagSpace(markdownBody: HTMLElement): void {
  if (typeof window === 'undefined') return;

  const removals: HTMLElement[] = [];
  const pendingMeasurements: Array<{ htmlPart: HTMLElement; tag: HTMLElement }> = [];

  markdownBody.querySelectorAll<HTMLElement>('.katex-display').forEach((display) => {
    const katexRoot = findDirectChildByClass(display, 'katex');
    const htmlPart = katexRoot ? findDirectChildByClass(katexRoot, 'katex-html') : null;
    if (!htmlPart) return;

    const tag = findDirectChildByClass(htmlPart, 'katex-tag');
    if (!tag) {
      removals.push(htmlPart);
      return;
    }

    pendingMeasurements.push({ htmlPart, tag });
  });

  // Read all layout metrics before mutating inline styles to prevent interleaved forced reflows.
  const updates: Array<{ htmlPart: HTMLElement; value: string }> = [];
  for (const { htmlPart, tag } of pendingMeasurements) {
    const tagWidth = tag.getBoundingClientRect().width;
    if (tagWidth <= 0) continue;

    const fontSize =
      parseFloat(window.getComputedStyle(htmlPart).fontSize) || FALLBACK_FONT_SIZE_PX;
    const spacePx = Math.ceil(tagWidth + fontSize * TAG_GAP_EM);
    updates.push({ htmlPart, value: `${spacePx}px` });
  }

  for (const htmlPart of removals) {
    if (htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)) {
      htmlPart.style.removeProperty(KATEX_TAG_SPACE_VAR);
    }
  }
  for (const { htmlPart, value } of updates) {
    if (htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR) !== value) {
      htmlPart.style.setProperty(KATEX_TAG_SPACE_VAR, value);
    }
  }
}

export function enhanceKatexTagSpace(markdownBody: HTMLElement): () => void {
  let disposed = false;
  let rafId: number | null = null;
  const sync = () => {
    if (!disposed) syncKatexTagSpace(markdownBody);
  };
  const scheduleSync = () => {
    if (disposed || rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      sync();
    });
  };

  sync();

  window.addEventListener('resize', scheduleSync);
  markdownBody.addEventListener('load', scheduleSync, true);

  let resizeObserver: ResizeObserver | undefined;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleSync);
    resizeObserver.observe(markdownBody);
  }

  let mutationObserver: MutationObserver | undefined;
  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(scheduleSync);
    mutationObserver.observe(markdownBody, { childList: true, subtree: true });
  }

  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (fonts) {
    fonts.ready.then(scheduleSync).catch(() => undefined);
    fonts.addEventListener?.('loadingdone', scheduleSync);
  }

  return () => {
    disposed = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.removeEventListener('resize', scheduleSync);
    markdownBody.removeEventListener('load', scheduleSync, true);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    fonts?.removeEventListener?.('loadingdone', scheduleSync);
  };
}
