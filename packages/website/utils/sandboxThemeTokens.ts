import type { SandboxThemeTokens } from './htmlSandbox';

export function readHostSandboxThemeTokens(): SandboxThemeTokens | undefined {
  if (typeof window === 'undefined' || !document.documentElement) {
    return undefined;
  }
  const styles = window.getComputedStyle(document.documentElement);
  const pick = (name: string) => {
    const val = styles.getPropertyValue(name).trim();
    return val || undefined;
  };
  const bg = pick('--vb-color-bg');
  const surface = pick('--vb-color-surface');
  const ink = pick('--vb-color-ink');
  const border = pick('--vb-color-border');
  if (!bg && !surface && !ink && !border) {
    return undefined;
  }
  return { bg, surface, ink, border };
}

export function observeHostSandboxThemeTokens(
  onChange: (tokens: SandboxThemeTokens | undefined) => void,
): () => void {
  if (typeof window === 'undefined' || typeof MutationObserver !== 'function') {
    return () => {};
  }

  let lastSignature = JSON.stringify(readHostSandboxThemeTokens() ?? null);
  let rafId: number | null = null;
  let observedStyleEl: Element | null = null;

  const check = () => {
    rafId = null;
    const nextTokens = readHostSandboxThemeTokens();
    const nextSignature = JSON.stringify(nextTokens ?? null);
    if (nextSignature !== lastSignature) {
      lastSignature = nextSignature;
      onChange(nextTokens);
    }
  };

  const scheduleCheck = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(check);
  };

  const observer = new MutationObserver(() => {
    const currentStyleEl = document.getElementById('vanblog-style-tokens');
    if (currentStyleEl && currentStyleEl !== observedStyleEl) {
      observedStyleEl = currentStyleEl;
      observer.observe(currentStyleEl, { childList: true, characterData: true, subtree: true });
    }
    scheduleCheck();
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, { attributes: true });
  }
  if (document.head) {
    observer.observe(document.head, { childList: true });
  }
  observedStyleEl = document.getElementById('vanblog-style-tokens');
  if (observedStyleEl) {
    observer.observe(observedStyleEl, { childList: true, characterData: true, subtree: true });
  }

  return () => {
    observer.disconnect();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}
