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

  markdownBody.querySelectorAll<HTMLElement>('.katex-display').forEach((display) => {
    const katexRoot = findDirectChildByClass(display, 'katex');
    const htmlPart = katexRoot ? findDirectChildByClass(katexRoot, 'katex-html') : null;
    if (!htmlPart) return;

    const tag = findDirectChildByClass(htmlPart, 'katex-tag');
    if (!tag) {
      if (htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)) {
        htmlPart.style.removeProperty(KATEX_TAG_SPACE_VAR);
      }
      return;
    }

    const tagWidth = tag.getBoundingClientRect().width;
    if (tagWidth <= 0) return;

    const fontSize =
      parseFloat(window.getComputedStyle(htmlPart).fontSize) || FALLBACK_FONT_SIZE_PX;
    const spacePx = Math.ceil(tagWidth + fontSize * TAG_GAP_EM);
    const nextValue = `${spacePx}px`;
    if (htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR) !== nextValue) {
      htmlPart.style.setProperty(KATEX_TAG_SPACE_VAR, nextValue);
    }
  });
}

export function enhanceKatexTagSpace(markdownBody: HTMLElement): () => void {
  let disposed = false;
  const sync = () => {
    if (!disposed) syncKatexTagSpace(markdownBody);
  };

  sync();

  window.addEventListener('resize', sync);
  markdownBody.addEventListener('load', sync, true);

  let resizeObserver: ResizeObserver | undefined;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => sync());
    resizeObserver.observe(markdownBody);
  }

  let mutationObserver: MutationObserver | undefined;
  if (typeof MutationObserver !== 'undefined') {
    mutationObserver = new MutationObserver(() => sync());
    mutationObserver.observe(markdownBody, { childList: true, subtree: true });
  }

  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (fonts) {
    fonts.ready.then(() => sync()).catch(() => undefined);
    fonts.addEventListener?.('loadingdone', sync);
  }

  return () => {
    disposed = true;
    window.removeEventListener('resize', sync);
    markdownBody.removeEventListener('load', sync, true);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    fonts?.removeEventListener?.('loadingdone', sync);
  };
}
