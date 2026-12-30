import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';
import { appendEditorBlock } from './editorActions.js';
import {
  HTML_PREVIEW_LANGUAGE,
  type MarkdownParser,
  type SandboxDarkAdaptMode,
  type SandboxThemeMode,
  type SandboxThemeTokens,
  buildHtmlPreviewPlaceholderText,
  clampSandboxHeight,
  extractRawFenceMeta,
  isHtmlPreviewLanguage,
  normalizeSandboxDarkAdapt,
  normalizeSandboxTheme,
  parseHtmlPreviewMeta,
} from './htmlPreviewMeta.js';
import { HTML_SANDBOX_HOST_URL } from './htmlSandbox.js';

export * from './htmlPreviewMeta.js';

const DEFAULT_INITIAL_HEIGHT = 320;
const VB_HTML_PREVIEW_SENTINEL_PREFIX = '__VB_HTML_PREVIEW__:';
const OVERLAY_HOST_CLASS = 'vb-html-preview-overlay-host';
const OVERLAY_SLOT_CLASS = 'vb-html-preview-slot';
const OVERLAY_SLOT_KEY_ATTRIBUTE = 'data-vb-html-slot-key';
const OVERLAY_RELEASE_DELAY_MS = 80;
const CARD_FULLSCREEN_CLASS = 'vb-html-preview-card--fullscreen';
const FOCUS_GUARD_CLASS = 'vb-html-preview-focus-guard';
const FOCUS_GUARD_ATTRIBUTE = 'data-vb-focus-guard';
const SOURCE_START_ATTRIBUTE = 'data-vb-source-start';
const SOURCE_END_ATTRIBUTE = 'data-vb-source-end';
const SOURCE_HOVER_ACTIVE_CLASS = 'vb-source-hover-active';

export interface HtmlPreviewCardHandle {
  setTheme: (theme: SandboxThemeMode) => void;
  setVisible: (visible: boolean) => void;
  destroy: () => void;
}

export interface EnhanceHtmlPreviewOptions {
  lazy?: boolean;
  debounceMs?: number;
  enableSourceAndCopy?: boolean;
  prefScopeSelector?: string;
  preserveSourceLineAttributes?: boolean;
  persistentOverlay?: boolean;
  lazyRoot?: Element | null;
  acquireScrollLock?: () => () => void;
  readThemeTokens?: () => SandboxThemeTokens;
  observeThemeTokens?: (onChange: (tokens: SandboxThemeTokens) => void) => () => void;
  copyText?: (source: string) => void;
  onCopySuccess?: (source: string) => void;
}

export interface HtmlPreviewPluginOptions extends EnhanceHtmlPreviewOptions {
  themeMode?: SandboxThemeMode;
  summary?: boolean;
  parseMarkdown?: MarkdownParser;
  withActions?: boolean;
}

interface PersistedDarkAdaptEntry {
  declaredDark: SandboxDarkAdaptMode;
  override: SandboxDarkAdaptMode;
}

interface AstHtmlPreviewEntry {
  title?: string;
  height?: number;
  dark?: SandboxDarkAdaptMode;
  source: string;
}

interface OverlayCardFocusControls {
  beforeGuard: HTMLSpanElement;
  afterGuard: HTMLSpanElement;
  getIframe: () => HTMLIFrameElement | null;
  isIframeFocusable: () => boolean;
}

const cardHandles = new WeakMap<HTMLElement, HtmlPreviewCardHandle>();
const cardFocusControls = new WeakMap<HTMLElement, OverlayCardFocusControls>();
const persistedDarkAdaptPrefs = new WeakMap<Element, Map<string, PersistedDarkAdaptEntry>>();

function buildCardPrefKey(index: number, title: string, source: string): string {
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) {
    hash = (hash * 31 + source.charCodeAt(i)) | 0;
  }
  return `${index}:${title}:${source.length}:${hash >>> 0}`;
}

function buildHtmlPreviewContentSignature(
  source: string,
  title: string,
  height: string,
  dark: string,
): string {
  const payload = `${title}\u0000${height}\u0000${dark}\u0000${source}`;
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${payload.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

function getPrefStore(
  container: HTMLElement,
  scopeSelector: string,
): Map<string, PersistedDarkAdaptEntry> {
  const scope = container.closest(scopeSelector) || container;
  let store = persistedDarkAdaptPrefs.get(scope);
  if (!store) {
    store = new Map();
    persistedDarkAdaptPrefs.set(scope, store);
  }
  return store;
}

export function createHandshakeToken(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2).padEnd(16, '0')}`;
}

function parseOptionalFixedHeight(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return clampSandboxHeight(parsed);
}

function createActionButton(
  label: string,
  action: string,
  pressed?: boolean,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'vb-html-preview-btn';
  button.dataset.vbAction = action;
  button.textContent = label;
  button.title = label;
  button.setAttribute('aria-label', label);
  if (typeof pressed === 'boolean') {
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  }
  return button;
}

function acquireDefaultBodyScrollLock(): () => void {
  if (typeof document === 'undefined' || !document.body) {
    return () => {};
  }
  const savedOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  return () => {
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.overflow = savedOverflow;
    }
  };
}

function createFocusGuard(position: 'before' | 'after'): HTMLSpanElement {
  const guard = document.createElement('span');
  guard.className = FOCUS_GUARD_CLASS;
  guard.setAttribute(FOCUS_GUARD_ATTRIBUTE, position);
  guard.setAttribute('aria-hidden', 'true');
  guard.tabIndex = -1;
  // Inline visually-hidden styles keep guards zero-footprint even without external CSS loaded.
  guard.style.position = 'absolute';
  guard.style.width = '1px';
  guard.style.height = '1px';
  guard.style.margin = '-1px';
  guard.style.padding = '0';
  guard.style.border = '0';
  guard.style.overflow = 'hidden';
  guard.style.clip = 'rect(0, 0, 0, 0)';
  guard.style.clipPath = 'inset(50%)';
  guard.style.pointerEvents = 'none';
  return guard;
}

function createHtmlPreviewCard(
  codeEl: HTMLElement,
  initialTheme: SandboxThemeMode,
  options: EnhanceHtmlPreviewOptions & {
    lazy: boolean;
    debounceMs: number;
    enableSourceAndCopy: boolean;
    prefStore?: Map<string, PersistedDarkAdaptEntry>;
    prefKey?: string;
    lazyRoot?: Element | null;
    initiallyVisible?: boolean;
    manageFocusOrder?: boolean;
    onIframeFocusReady?: () => void;
    onIframeFocusReset?: () => void;
    onLayoutChange?: () => void;
  },
): { cardEl: HTMLElement; handle: HtmlPreviewCardHandle } {
  const source = codeEl.textContent || '';
  const title = (codeEl.getAttribute('data-vb-html-title') || '').trim();
  const fixedHeight = parseOptionalFixedHeight(codeEl.getAttribute('data-vb-html-height'));

  let currentTheme = normalizeSandboxTheme(initialTheme);
  const declaredDark = normalizeSandboxDarkAdapt(codeEl.getAttribute('data-vb-html-dark'));
  const savedEntry =
    options.prefStore && options.prefKey ? options.prefStore.get(options.prefKey) : undefined;
  let savedPref: SandboxDarkAdaptMode | undefined;
  if (savedEntry) {
    if (savedEntry.declaredDark === declaredDark) {
      savedPref = savedEntry.override;
    } else if (options.prefStore && options.prefKey) {
      options.prefStore.delete(options.prefKey);
    }
  }
  let currentDarkAdapt: SandboxDarkAdaptMode = savedPref ?? declaredDark;
  let effectiveAdapt: 'off' | 'base' | 'invert' = currentTheme === 'dark' ? 'base' : 'off';
  let currentHeight = fixedHeight ?? clampSandboxHeight(DEFAULT_INITIAL_HEIGHT);
  let showingSource = false;
  let isFullscreen = false;
  let destroyed = false;
  let cardVisible = options.initiallyVisible !== false;

  let activeIframe: HTMLIFrameElement | null = null;
  let activeToken = '';
  let activeInitPort: MessagePort | null = null;
  let activeLivePort: MessagePort | null = null;
  let observer: IntersectionObserver | null = null;
  let debounceTimer: number | null = null;
  let copyFeedbackTimer: number | null = null;
  let releaseScrollLock: (() => void) | null = null;

  const cardEl = document.createElement('div');
  cardEl.className = 'vb-html-preview-card';
  cardEl.dataset.vbHtmlMode = 'preview';

  const toolbarEl = document.createElement('div');
  toolbarEl.className = 'vb-html-preview-toolbar';

  const metaEl = document.createElement('div');
  metaEl.className = 'vb-html-preview-meta';

  const badgeEl = document.createElement('span');
  badgeEl.className = 'vb-html-preview-badge';
  badgeEl.textContent = 'HTML';

  const titleEl = document.createElement('span');
  titleEl.className = 'vb-html-preview-title';
  titleEl.textContent = title || '交互预览';

  metaEl.appendChild(badgeEl);
  metaEl.appendChild(titleEl);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'vb-html-preview-actions';

  const sourceBtn = options.enableSourceAndCopy
    ? createActionButton('查看源码', 'source', false)
    : null;
  const copyBtn = options.enableSourceAndCopy ? createActionButton('复制', 'copy') : null;
  const darkAdaptBtn = createActionButton('智能暗色', 'dark-adapt', false);
  const resetBtn = createActionButton('重置', 'reset');
  const fullscreenBtn = createActionButton('全屏', 'fullscreen', false);
  const actionButtons = [sourceBtn, copyBtn, darkAdaptBtn, resetBtn, fullscreenBtn].filter(
    (button): button is HTMLButtonElement => Boolean(button),
  );
  if (options.manageFocusOrder) {
    actionButtons.forEach((button) => {
      button.tabIndex = -1;
    });
  }

  const syncDarkAdaptButton = () => {
    const isInverted = effectiveAdapt === 'invert';
    const label = isInverted ? '还原原色' : '智能暗色';
    const tooltip = isInverted ? '已启用智能暗色，点击切回原色' : '点击启用智能暗色反转';
    darkAdaptBtn.hidden = currentTheme !== 'dark';
    darkAdaptBtn.textContent = label;
    darkAdaptBtn.title = tooltip;
    darkAdaptBtn.setAttribute('aria-label', tooltip);
    darkAdaptBtn.setAttribute('aria-pressed', isInverted ? 'true' : 'false');
  };
  syncDarkAdaptButton();

  if (sourceBtn) actionsEl.appendChild(sourceBtn);
  if (copyBtn) actionsEl.appendChild(copyBtn);
  actionsEl.appendChild(darkAdaptBtn);
  actionsEl.appendChild(resetBtn);
  actionsEl.appendChild(fullscreenBtn);

  toolbarEl.appendChild(metaEl);
  toolbarEl.appendChild(actionsEl);

  const stageEl = document.createElement('div');
  stageEl.className = 'vb-html-preview-stage';
  stageEl.style.height = `${currentHeight}px`;

  const loadingEl = document.createElement('div');
  loadingEl.className = 'vb-html-preview-loading';
  loadingEl.textContent = options.debounceMs > 0 ? '准备交互预览中...' : '加载交互预览中...';
  stageEl.appendChild(loadingEl);

  const beforeGuard = options.manageFocusOrder ? createFocusGuard('before') : null;
  const afterGuard = options.manageFocusOrder ? createFocusGuard('after') : null;
  if (beforeGuard && afterGuard) {
    stageEl.appendChild(beforeGuard);
    stageEl.appendChild(afterGuard);
  }

  const resetIframeGuards = () => {
    if (beforeGuard) beforeGuard.tabIndex = -1;
    if (afterGuard) afterGuard.tabIndex = -1;
    if (options.manageFocusOrder && activeIframe) {
      activeIframe.tabIndex = -1;
    }
    options.onIframeFocusReset?.();
  };

  let sourceWrapEl: HTMLDivElement | null = null;
  if (options.enableSourceAndCopy) {
    sourceWrapEl = document.createElement('div');
    sourceWrapEl.className = 'vb-html-preview-source';
    sourceWrapEl.hidden = true;

    const sourcePreEl = document.createElement('pre');
    sourcePreEl.className = 'vb-html-preview-source-pre';
    const sourceCodeEl = document.createElement('code');
    sourceCodeEl.className = 'vb-html-preview-source-code';
    sourceCodeEl.textContent = source;
    sourcePreEl.appendChild(sourceCodeEl);
    sourceWrapEl.appendChild(sourcePreEl);
  }

  cardEl.appendChild(toolbarEl);
  cardEl.appendChild(stageEl);
  if (sourceWrapEl) {
    cardEl.appendChild(sourceWrapEl);
  }

  const closePort = (port: MessagePort | null) => {
    if (!port) return;
    port.onmessage = null;
    try {
      port.close();
    } catch (error) {
      // Closing an already closed or detached MessagePort can throw in jsdom/mocked environments.
      void error;
    }
  };

  const teardownSandbox = () => {
    closePort(activeInitPort);
    activeInitPort = null;
    closePort(activeLivePort);
    activeLivePort = null;
    activeToken = '';
    if (activeIframe) {
      // Remove and clear the iframe before resetting guards so peer cards do not see the
      // tearing-down iframe as an active focus target and stay stuck armed.
      const iframeToRemove = activeIframe;
      activeIframe = null;
      iframeToRemove.tabIndex = -1;
      iframeToRemove.remove();
    }
    resetIframeGuards();
  };

  const cancelPendingMount = () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };

  const applyCardVisibility = () => {
    cardEl.hidden = !cardVisible;
    if (cardVisible) {
      cardEl.removeAttribute('aria-hidden');
      cardEl.removeAttribute('inert');
      cardEl.style.removeProperty('pointer-events');
    } else {
      resetIframeGuards();
      cardEl.setAttribute('aria-hidden', 'true');
      cardEl.setAttribute('inert', '');
      cardEl.style.pointerEvents = 'none';
    }
    actionButtons.forEach((button) => {
      button.disabled = !cardVisible;
    });
  };

  const mountSandbox = () => {
    if (destroyed || !cardVisible) return;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    teardownSandbox();
    loadingEl.textContent = '加载交互预览中...';
    loadingEl.hidden = false;

    activeToken = createHandshakeToken();
    const iframe = document.createElement('iframe');
    iframe.className = 'vb-html-preview-iframe';
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('title', title || '交互式 HTML 预览');
    iframe.src = HTML_SANDBOX_HOST_URL;
    if (options.manageFocusOrder) {
      iframe.tabIndex = -1;
    }

    activeIframe = iframe;
    if (afterGuard) {
      stageEl.insertBefore(iframe, afterGuard);
    } else {
      stageEl.appendChild(iframe);
    }
    options.onIframeFocusReady?.();
  };

  const setSourceVisible = (nextVisible: boolean) => {
    if (!sourceWrapEl || !sourceBtn) return;
    showingSource = nextVisible;
    stageEl.hidden = nextVisible;
    sourceWrapEl.hidden = !nextVisible;
    if (nextVisible) {
      resetIframeGuards();
    }
    cardEl.dataset.vbHtmlMode = nextVisible ? 'source' : 'preview';
    const nextLabel = nextVisible ? '返回预览' : '查看源码';
    sourceBtn.textContent = nextLabel;
    sourceBtn.title = nextLabel;
    sourceBtn.setAttribute('aria-label', nextLabel);
    sourceBtn.setAttribute('aria-pressed', nextVisible ? 'true' : 'false');
    if (!nextVisible && activeIframe) {
      options.onIframeFocusReady?.();
    }
    options.onLayoutChange?.();
  };

  const onEscapeKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && isFullscreen) {
      event.preventDefault();
      setFullscreen(false);
      fullscreenBtn.focus();
    }
  };

  const setFullscreen = (nextFullscreen: boolean) => {
    if (isFullscreen === nextFullscreen) return;
    isFullscreen = nextFullscreen;
    cardEl.classList.toggle(CARD_FULLSCREEN_CLASS, nextFullscreen);
    if (nextFullscreen) {
      if (showingSource) {
        setSourceVisible(false);
      }
      stageEl.style.removeProperty('height');
      releaseScrollLock = options.acquireScrollLock
        ? options.acquireScrollLock()
        : acquireDefaultBodyScrollLock();
      document.addEventListener('keydown', onEscapeKey);
      if (!activeIframe && cardVisible) {
        cancelPendingMount();
        mountSandbox();
      }
      fullscreenBtn.textContent = '退出全屏';
      fullscreenBtn.title = '退出全屏';
      fullscreenBtn.setAttribute('aria-label', '退出全屏');
      fullscreenBtn.setAttribute('aria-pressed', 'true');
    } else {
      stageEl.style.height = `${currentHeight}px`;
      document.removeEventListener('keydown', onEscapeKey);
      if (releaseScrollLock) {
        releaseScrollLock();
        releaseScrollLock = null;
      }
      if (fixedHeight === null && activeLivePort) {
        window.requestAnimationFrame(() => {
          if (!destroyed && !isFullscreen) {
            activeLivePort?.postMessage({ type: 'vb-sandbox-measure' });
          }
        });
      }
      fullscreenBtn.textContent = '全屏';
      fullscreenBtn.title = '全屏预览';
      fullscreenBtn.setAttribute('aria-label', '全屏预览');
      fullscreenBtn.setAttribute('aria-pressed', 'false');
    }
    options.onLayoutChange?.();
  };

  const buildThemePayload = (theme: SandboxThemeMode, tokensOverride?: SandboxThemeTokens) => {
    const tokens = tokensOverride ?? options.readThemeTokens?.();
    return {
      type: 'vb-sandbox-theme',
      theme,
      darkAdapt: currentDarkAdapt,
      ...(tokens !== undefined ? { tokens } : {}),
    };
  };

  const onWindowMessage = (event: MessageEvent) => {
    if (
      destroyed ||
      !activeIframe ||
      event.source !== activeIframe.contentWindow ||
      event.origin !== window.location.origin
    ) {
      return;
    }
    const data = event.data;
    if (!data || typeof data !== 'object') {
      return;
    }

    if (data.type === 'vb-sandbox-boot') {
      closePort(activeInitPort);
      const initChannel = new MessageChannel();
      activeInitPort = initChannel.port1;
      activeIframe.contentWindow?.postMessage({ type: 'vb-sandbox-init' }, window.location.origin, [
        initChannel.port2,
      ]);
      const tokens = options.readThemeTokens?.();
      initChannel.port1.postMessage({
        type: 'vb-sandbox-render',
        html: source,
        theme: currentTheme,
        darkAdapt: currentDarkAdapt,
        ...(tokens !== undefined ? { tokens } : {}),
        token: activeToken,
      });
      return;
    }

    if (data.type === 'vb-sandbox-mounted' && data.token === activeToken) {
      closePort(activeInitPort);
      activeInitPort = null;
      closePort(activeLivePort);

      const liveChannel = new MessageChannel();
      activeLivePort = liveChannel.port1;
      liveChannel.port1.onmessage = (portEvent: MessageEvent) => {
        const msg = portEvent.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'vb-sandbox-height' && typeof msg.height === 'number') {
          if (fixedHeight === null && !isFullscreen) {
            currentHeight = clampSandboxHeight(msg.height);
            stageEl.style.height = `${currentHeight}px`;
            options.onLayoutChange?.();
          }
          return;
        }
        if (
          msg.type === 'vb-sandbox-adapt-state' &&
          (msg.effectiveAdapt === 'off' ||
            msg.effectiveAdapt === 'base' ||
            msg.effectiveAdapt === 'invert')
        ) {
          effectiveAdapt = msg.effectiveAdapt;
          syncDarkAdaptButton();
          return;
        }
        if (msg.type === 'vb-sandbox-escape' && isFullscreen) {
          setFullscreen(false);
          fullscreenBtn.focus();
        }
      };
      activeIframe.contentWindow?.postMessage(
        { type: 'vb-sandbox-live-init', token: activeToken },
        window.location.origin,
        [liveChannel.port2],
      );
      liveChannel.port1.postMessage(buildThemePayload(currentTheme));
      loadingEl.hidden = true;
    }
  };

  darkAdaptBtn.addEventListener('click', () => {
    currentDarkAdapt = effectiveAdapt === 'invert' ? 'off' : 'invert';
    effectiveAdapt = currentDarkAdapt === 'invert' ? 'invert' : 'off';
    if (options.prefStore && options.prefKey) {
      options.prefStore.set(options.prefKey, {
        declaredDark,
        override: currentDarkAdapt,
      });
    }
    syncDarkAdaptButton();
    if (activeLivePort) {
      activeLivePort.postMessage(buildThemePayload(currentTheme));
    }
  });

  sourceBtn?.addEventListener('click', () => {
    setSourceVisible(!showingSource);
  });

  copyBtn?.addEventListener('click', () => {
    options.copyText?.(source);
    options.onCopySuccess?.(source);
    copyBtn.textContent = '已复制';
    if (copyFeedbackTimer !== null) {
      window.clearTimeout(copyFeedbackTimer);
    }
    copyFeedbackTimer = window.setTimeout(() => {
      copyFeedbackTimer = null;
      copyBtn.textContent = '复制';
    }, 1500);
  });

  resetBtn.addEventListener('click', () => {
    if (showingSource) {
      setSourceVisible(false);
    }
    cancelPendingMount();
    if (cardVisible) {
      mountSandbox();
    }
  });

  fullscreenBtn.addEventListener('click', () => {
    setFullscreen(!isFullscreen);
  });

  window.addEventListener('message', onWindowMessage);
  const stopObservingTokens = options.observeThemeTokens
    ? options.observeThemeTokens((tokens) => {
        if (destroyed || !activeLivePort) return;
        activeLivePort.postMessage(buildThemePayload(currentTheme, tokens));
      })
    : () => {};

  const scheduleMount = () => {
    if (destroyed || !cardVisible || activeIframe) return;
    if (options.lazy && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            mountSandbox();
          }
        },
        options.lazyRoot
          ? { root: options.lazyRoot, rootMargin: '300px 0px' }
          : { rootMargin: '200px 0px' },
      );
      observer.observe(cardEl);
      return;
    }
    mountSandbox();
  };

  const requestMount = () => {
    if (destroyed || !cardVisible || activeIframe || debounceTimer !== null || observer) {
      return;
    }
    if (options.debounceMs > 0) {
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (!destroyed && cardVisible) {
          scheduleMount();
        }
      }, options.debounceMs);
      return;
    }
    scheduleMount();
  };

  applyCardVisibility();
  requestMount();

  const handle: HtmlPreviewCardHandle = {
    setTheme(nextTheme: SandboxThemeMode) {
      const normalized = normalizeSandboxTheme(nextTheme);
      currentTheme = normalized;
      if (normalized !== 'dark') {
        effectiveAdapt = 'off';
      }
      syncDarkAdaptButton();
      if (activeLivePort) {
        activeLivePort.postMessage(buildThemePayload(normalized));
      }
    },
    setVisible(nextVisible: boolean) {
      if (cardVisible === nextVisible) return;
      cardVisible = nextVisible;
      if (!cardVisible && isFullscreen) {
        setFullscreen(false);
      }
      applyCardVisibility();
      if (!cardVisible) {
        cancelPendingMount();
      } else if (!activeIframe) {
        requestMount();
      } else {
        options.onIframeFocusReady?.();
      }
      options.onLayoutChange?.();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelPendingMount();
      if (copyFeedbackTimer !== null) {
        window.clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
      }
      if (isFullscreen) {
        setFullscreen(false);
      }
      stopObservingTokens();
      window.removeEventListener('message', onWindowMessage);
      document.removeEventListener('keydown', onEscapeKey);
      teardownSandbox();
      cardHandles.delete(cardEl);
      cardFocusControls.delete(cardEl);
    },
  };

  if (beforeGuard && afterGuard) {
    cardFocusControls.set(cardEl, {
      beforeGuard,
      afterGuard,
      getIframe: () => activeIframe,
      isIframeFocusable: () =>
        !destroyed &&
        cardVisible &&
        !showingSource &&
        activeIframe !== null &&
        activeIframe.isConnected &&
        isElementVisibleInLayout(activeIframe),
    });
  }

  return { cardEl, handle };
}

interface OverlayAncestorContext {
  tagName: string;
  prev: string | null;
  next: string | null;
}

interface OverlayContextInfo {
  prev: string | null;
  next: string | null;
  nearestHeading: string | null;
  ancestors: OverlayAncestorContext[];
}

interface OverlayEntry {
  slotKey: string;
  signature: string;
  cardEl: HTMLElement;
  handle: HtmlPreviewCardHandle;
  focusControls: OverlayCardFocusControls | null;
  slotEl: HTMLElement;
  height: number;
  lastClaimedGeneration: number;
  orderIndex: number;
  context: OverlayContextInfo;
  visible: boolean;
}

interface OverlayHostState {
  previewEl: HTMLElement;
  hostEl: HTMLElement;
  markdownBody: HTMLElement;
  entries: Map<string, OverlayEntry>;
  generation: number;
  pendingReleasedGeneration: number;
  releaseTimer: number | null;
  focusSettleTimer: number | null;
  layoutCancel: (() => void) | null;
  resizeObserver: ResizeObserver | null;
  domObserver: MutationObserver | null;
  keydownListener: ((event: KeyboardEvent) => void) | null;
  focusInListener: ((event: FocusEvent) => void) | null;
  windowBlurListener: (() => void) | null;
  windowFocusListener: (() => void) | null;
  toggleListener: (() => void) | null;
  overlayGuardsArmed: boolean;
  suppressAfterGuardEntry: OverlayEntry | null;
  syncedTheme: SandboxThemeMode | null;
  lastTabDirection: 1 | -1;
  disposed: boolean;
  syncLayout: (immediate?: boolean) => void;
  syncVisibility: () => void;
  dispose: () => void;
}

const overlayHostStates = new WeakMap<HTMLElement, OverlayHostState>();
const overlayStatesByDocument = new WeakMap<Document, Set<OverlayHostState>>();

function getDocumentOverlayStates(ownerDocument: Document | null): Set<OverlayHostState> | null {
  if (!ownerDocument) return null;
  return overlayStatesByDocument.get(ownerDocument) ?? null;
}

function registerOverlayState(state: OverlayHostState): void {
  const ownerDocument = state.previewEl.ownerDocument;
  if (!ownerDocument) return;
  let set = overlayStatesByDocument.get(ownerDocument);
  if (!set) {
    set = new Set();
    overlayStatesByDocument.set(ownerDocument, set);
  }
  set.add(state);
}

function unregisterOverlayState(state: OverlayHostState): void {
  const ownerDocument = state.previewEl.ownerDocument;
  if (!ownerDocument) return;
  const set = overlayStatesByDocument.get(ownerDocument);
  if (!set) return;
  set.delete(state);
  if (set.size === 0) {
    overlayStatesByDocument.delete(ownerDocument);
  }
}

function scheduleLayoutFrame(callback: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const frameId = window.requestAnimationFrame(() => callback());
    return () => window.cancelAnimationFrame(frameId);
  }
  const timerId = window.setTimeout(callback, 16);
  return () => window.clearTimeout(timerId);
}

function applySourceRangeAttributes(
  target: HTMLElement,
  start: string | null,
  end: string | null,
  enabled: boolean,
): void {
  if (enabled && start && end) {
    target.setAttribute(SOURCE_START_ATTRIBUTE, start);
    target.setAttribute(SOURCE_END_ATTRIBUTE, end);
    return;
  }
  target.removeAttribute(SOURCE_START_ATTRIBUTE);
  target.removeAttribute(SOURCE_END_ATTRIBUTE);
}

function isElementVisibleInLayout(element: HTMLElement): boolean {
  const view =
    element.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  let current: HTMLElement | null = element;
  while (current) {
    if (current.hasAttribute('hidden')) return false;
    const parent: HTMLElement | null = current.parentElement;
    if (
      parent &&
      parent.tagName === 'DETAILS' &&
      !parent.hasAttribute('open') &&
      current.tagName !== 'SUMMARY'
    ) {
      return false;
    }
    const style = view?.getComputedStyle(current);
    if (
      style &&
      (style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.getPropertyValue('content-visibility') === 'hidden')
    ) {
      return false;
    }
    current = parent;
  }
  return true;
}

const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]',
].join(', ');
const DOCUMENT_POSITION_PRECEDING = 2;
const DOCUMENT_POSITION_FOLLOWING = 4;

function getNaturalTabIndex(element: HTMLElement): number {
  const attr = element.getAttribute('tabindex');
  if (attr !== null) {
    const parsed = Number.parseInt(attr, 10);
    return Number.isFinite(parsed) ? parsed : -1;
  }
  if (element.isContentEditable) return 0;
  switch (element.tagName) {
    case 'A':
    case 'AREA':
      return element.hasAttribute('href') ? 0 : -1;
    case 'BUTTON':
    case 'SELECT':
    case 'TEXTAREA':
      return element.hasAttribute('disabled') ? -1 : 0;
    case 'INPUT':
      return element.hasAttribute('disabled') || (element as HTMLInputElement).type === 'hidden'
        ? -1
        : 0;
    case 'IFRAME':
    case 'SUMMARY':
      return 0;
    default:
      return -1;
  }
}

function isTabbableElement(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled')) return false;
  if (element.closest('[inert]')) return false;
  if (getNaturalTabIndex(element) < 0) return false;
  return isElementVisibleInLayout(element);
}

function collectTabbableElements(ownerDocument: Document): HTMLElement[] {
  const candidates = Array.from(
    ownerDocument.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR),
  ).filter((element) => {
    if (element.closest(`.${OVERLAY_HOST_CLASS}`)) return false;
    return isTabbableElement(element);
  });
  const positive: HTMLElement[] = [];
  const zero: HTMLElement[] = [];
  candidates.forEach((element) => {
    if (getNaturalTabIndex(element) > 0) positive.push(element);
    else zero.push(element);
  });
  positive.sort((left, right) => {
    const delta = getNaturalTabIndex(left) - getNaturalTabIndex(right);
    if (delta !== 0) return delta;
    return left.compareDocumentPosition(right) & DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  return [...positive, ...zero];
}

function findAdjacentTabbable(slotEl: HTMLElement, backwards: boolean): HTMLElement | null {
  const ownerDocument = slotEl.ownerDocument;
  if (!ownerDocument) return null;
  const tabbables = collectTabbableElements(ownerDocument);
  const slotIndex = tabbables.indexOf(slotEl);
  if (slotIndex !== -1) {
    return tabbables[slotIndex + (backwards ? -1 : 1)] ?? null;
  }
  if (backwards) {
    for (let index = tabbables.length - 1; index >= 0; index -= 1) {
      if (slotEl.compareDocumentPosition(tabbables[index]) & DOCUMENT_POSITION_PRECEDING) {
        return tabbables[index];
      }
    }
    return null;
  }
  for (const tabbable of tabbables) {
    if (slotEl.compareDocumentPosition(tabbable) & DOCUMENT_POSITION_FOLLOWING) {
      return tabbable;
    }
  }
  return null;
}

function focusAdjacentTabbable(slotEl: HTMLElement, backwards: boolean): boolean {
  const target = findAdjacentTabbable(slotEl, backwards);
  if (!target) return false;
  target.focus();
  return true;
}

function getCardControls(cardEl: HTMLElement): HTMLElement[] {
  return Array.from(
    cardEl.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]'),
  ).filter((element) => {
    if (
      element === cardEl ||
      element.tagName === 'IFRAME' ||
      element.hasAttribute(FOCUS_GUARD_ATTRIBUTE)
    ) {
      return false;
    }
    if ((element as HTMLButtonElement).disabled || element.hidden) return false;
    return isElementVisibleInLayout(element);
  });
}

function resetEntryGuards(entry: OverlayEntry): void {
  const controls = entry.focusControls;
  if (!controls) return;
  controls.beforeGuard.tabIndex = -1;
  controls.afterGuard.tabIndex = -1;
  const iframe = controls.getIframe();
  if (iframe) iframe.tabIndex = -1;
}

function forEachDocumentOverlayState(
  state: OverlayHostState,
  callback: (peer: OverlayHostState) => void,
): void {
  const peers = getDocumentOverlayStates(state.previewEl.ownerDocument);
  if (!peers || peers.size === 0) {
    callback(state);
    return;
  }
  peers.forEach((peer) => {
    if (!peer.disposed) callback(peer);
  });
}

const OVERLAY_DOM_OBSERVER_OPTIONS: MutationObserverInit = {
  attributes: true,
  attributeFilter: ['class', 'open', 'hidden', 'style'],
  attributeOldValue: true,
  subtree: true,
};

function normalizeClassesWithoutHover(value: string | null): string {
  if (!value) return '';
  return value
    .split(/\s+/)
    .filter((token) => token && token !== SOURCE_HOVER_ACTIVE_CLASS)
    .sort()
    .join(' ');
}

function isHoverOnlyClassMutation(
  oldValue: string | null | undefined,
  newValue: string | null,
): boolean {
  if (oldValue === undefined) return false;
  return normalizeClassesWithoutHover(oldValue) === normalizeClassesWithoutHover(newValue);
}

function isAnyOverlayIframeFocusTarget(state: OverlayHostState, target: Element | null): boolean {
  if (!target) return false;
  let matched = false;
  forEachDocumentOverlayState(state, (peer) => {
    if (matched) return;
    for (const entry of peer.entries.values()) {
      const controls = entry.focusControls;
      if (!controls) continue;
      if (
        (target === controls.getIframe() ||
          target === controls.beforeGuard ||
          target === controls.afterGuard) &&
        controls.isIframeFocusable()
      ) {
        matched = true;
        return;
      }
    }
  });
  return matched;
}

function disarmAllOverlayGuards(state: OverlayHostState): void {
  forEachDocumentOverlayState(state, (peer) => {
    peer.overlayGuardsArmed = false;
    peer.suppressAfterGuardEntry = null;
    peer.entries.forEach((entry) => {
      resetEntryGuards(entry);
    });
  });
}

function isAnyDocumentOverlayArmed(state: OverlayHostState): boolean {
  let armed = false;
  forEachDocumentOverlayState(state, (peer) => {
    if (peer.overlayGuardsArmed) {
      armed = true;
    }
  });
  return armed;
}

function syncEntryGuardsWithArmedState(state: OverlayHostState, entry: OverlayEntry): void {
  const controls = entry.focusControls;
  const iframe = controls?.getIframe();
  if (!controls || !iframe || entry.cardEl.hidden || !controls.isIframeFocusable()) {
    resetEntryGuards(entry);
    return;
  }
  if (!isAnyDocumentOverlayArmed(state)) {
    return;
  }
  // Cards that lazy-mount or become visible while focus remains inside another sandbox iframe
  // must join the armed guard layer immediately, keeping their iframe untabbable until entered.
  controls.beforeGuard.tabIndex = 0;
  controls.afterGuard.tabIndex = 0;
  if (state.previewEl.ownerDocument?.activeElement !== iframe) {
    iframe.tabIndex = -1;
  }
}

function armAllOverlayGuards(state: OverlayHostState, focusedEntry: OverlayEntry | null): void {
  forEachDocumentOverlayState(state, (peer) => {
    peer.overlayGuardsArmed = true;
    peer.entries.forEach((entry) => {
      const controls = entry.focusControls;
      const iframe = controls?.getIframe();
      if (!controls || !iframe || entry.cardEl.hidden || !controls.isIframeFocusable()) {
        resetEntryGuards(entry);
        return;
      }
      // Arm guards on every visible sandbox card while focus is inside the iframe layer so direct
      // opaque-iframe-to-iframe mouse clicks (which emit no parent events) still hit the right guard.
      controls.beforeGuard.tabIndex = 0;
      controls.afterGuard.tabIndex = 0;
      iframe.tabIndex = entry === focusedEntry ? 0 : -1;
    });
  });
}

function armEntryForForwardTab(state: OverlayHostState, entry: OverlayEntry): void {
  const controls = entry.focusControls;
  const iframe = controls?.getIframe();
  if (!controls || !iframe || entry.cardEl.hidden || !controls.isIframeFocusable()) {
    disarmAllOverlayGuards(state);
    return;
  }
  disarmAllOverlayGuards(state);
  // Keep beforeGuard out of the tab stop when stepping forward from the toolbar so Tab enters
  // the sandbox in one press; blur/focusin immediately arms all guards for exit.
  controls.beforeGuard.tabIndex = -1;
  controls.afterGuard.tabIndex = 0;
  iframe.tabIndex = 0;
  state.overlayGuardsArmed = true;
}

function armAfterGuardForNativeShiftTab(state: OverlayHostState, entry: OverlayEntry): boolean {
  const controls = entry.focusControls;
  const iframe = controls?.getIframe();
  if (!controls || !iframe || entry.cardEl.hidden || !controls.isIframeFocusable()) {
    return false;
  }
  disarmAllOverlayGuards(state);
  controls.beforeGuard.tabIndex = 0;
  iframe.tabIndex = 0;
  controls.afterGuard.tabIndex = 0;
  state.suppressAfterGuardEntry = entry;
  try {
    // Move focus to afterGuard without preventing default so the browser runs a real Shift+Tab
    // into the sandbox iframe's last focusable control in a single keypress.
    controls.afterGuard.focus({ preventScroll: true });
  } finally {
    state.suppressAfterGuardEntry = null;
  }
  state.overlayGuardsArmed = true;
  return true;
}

function findEntryBySlot(state: OverlayHostState, slotEl: HTMLElement | null): OverlayEntry | null {
  if (!slotEl || !slotEl.classList.contains(OVERLAY_SLOT_CLASS)) return null;
  const slotKey = slotEl.getAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE);
  if (!slotKey) return null;
  const entry = state.entries.get(slotKey);
  return entry && entry.slotEl === slotEl ? entry : null;
}

function prepareBackwardIframeEntry(state: OverlayHostState, currentEl: HTMLElement): boolean {
  const prev = findAdjacentTabbable(currentEl, true);
  const targetEntry = findEntryBySlot(state, prev);
  if (!targetEntry) return false;
  return armAfterGuardForNativeShiftTab(state, targetEntry);
}

function focusCardIframe(state: OverlayHostState, entry: OverlayEntry): boolean {
  const controls = entry.focusControls;
  if (!controls || entry.cardEl.hidden || !controls.isIframeFocusable()) return false;
  const iframe = controls.getIframe();
  if (!iframe) return false;
  armAllOverlayGuards(state, entry);
  iframe.focus();
  return true;
}

function focusCardEdge(entry: OverlayEntry, edge: 'first' | 'last'): boolean {
  if (entry.cardEl.hidden) return false;
  const controls = getCardControls(entry.cardEl);
  if (controls.length === 0) return false;
  const target = edge === 'first' ? controls[0] : controls[controls.length - 1];
  target.focus();
  return true;
}

function bindOverlayGuards(entry: OverlayEntry, state: OverlayHostState): void {
  const controls = entry.focusControls;
  if (!controls) return;
  controls.beforeGuard.addEventListener('focus', () => {
    if (state.disposed) return;
    // Keydowns inside an opaque-origin sandbox iframe never reach the parent capture listener,
    // so reset direction here before delegating focus to an adjacent slot.
    state.lastTabDirection = -1;
    disarmAllOverlayGuards(state);
    if (!focusCardEdge(entry, 'last') && !focusAdjacentTabbable(entry.slotEl, true)) {
      controls.beforeGuard.blur();
    }
  });
  controls.afterGuard.addEventListener('focus', () => {
    if (state.disposed) return;
    if (state.suppressAfterGuardEntry === entry) return;
    state.lastTabDirection = 1;
    disarmAllOverlayGuards(state);
    if (entry.cardEl.classList.contains(CARD_FULLSCREEN_CLASS)) {
      if (!focusCardEdge(entry, 'first')) {
        controls.afterGuard.blur();
      }
      return;
    }
    if (!focusAdjacentTabbable(entry.slotEl, false)) {
      controls.afterGuard.blur();
    }
  });
}

function bindOverlaySlot(slotEl: HTMLElement, entry: OverlayEntry, state: OverlayHostState): void {
  slotEl.addEventListener('focus', () => {
    if (state.disposed || entry.slotEl !== slotEl) return;
    if (state.lastTabDirection < 0) {
      if (focusCardIframe(state, entry)) return;
      if (focusCardEdge(entry, 'last')) return;
      focusAdjacentTabbable(slotEl, true);
      return;
    }
    if (focusCardEdge(entry, 'first')) return;
    if (focusCardIframe(state, entry)) return;
    focusAdjacentTabbable(slotEl, false);
  });
  slotEl.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    if (state.disposed || entry.slotEl !== slotEl) return;
    const backwards = event.shiftKey;
    if (backwards) {
      if (focusCardIframe(state, entry) || focusCardEdge(entry, 'last')) {
        event.preventDefault();
        return;
      }
    } else if (focusCardEdge(entry, 'first') || focusCardIframe(state, entry)) {
      event.preventDefault();
      return;
    }
    if (focusAdjacentTabbable(slotEl, backwards)) {
      event.preventDefault();
    }
  });
}

function bindOverlayCardFocus(
  cardEl: HTMLElement,
  entry: OverlayEntry,
  state: OverlayHostState,
): void {
  cardEl.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.key !== 'Tab' ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      state.disposed
    ) {
      return;
    }
    const activeElement = cardEl.ownerDocument.activeElement as HTMLElement | null;
    const controls = getCardControls(cardEl);
    if (controls.length === 0) {
      if (focusAdjacentTabbable(entry.slotEl, event.shiftKey)) {
        event.preventDefault();
      }
      return;
    }
    const currentIndex = activeElement ? controls.indexOf(activeElement) : -1;
    if (currentIndex === -1) return;
    const isFullscreen = cardEl.classList.contains(CARD_FULLSCREEN_CLASS);
    if (event.shiftKey) {
      if (currentIndex > 0) {
        event.preventDefault();
        controls[currentIndex - 1].focus();
        return;
      }
      if (isFullscreen) {
        if (armAfterGuardForNativeShiftTab(state, entry)) {
          return;
        }
        event.preventDefault();
        controls[controls.length - 1].focus();
        return;
      }
      if (prepareBackwardIframeEntry(state, entry.slotEl)) {
        return;
      }
      if (focusAdjacentTabbable(entry.slotEl, true)) {
        event.preventDefault();
      }
      return;
    }
    if (currentIndex < controls.length - 1) {
      event.preventDefault();
      controls[currentIndex + 1].focus();
      return;
    }
    if (entry.focusControls?.isIframeFocusable()) {
      armEntryForForwardTab(state, entry);
      return;
    }
    if (isFullscreen) {
      event.preventDefault();
      controls[0].focus();
      return;
    }
    if (focusAdjacentTabbable(entry.slotEl, false)) {
      event.preventDefault();
    }
  });
}

function layoutOverlayEntry(
  state: OverlayHostState,
  entry: OverlayEntry,
  previewRect: DOMRect,
  scrollTop: number,
  scrollLeft: number,
): void {
  const { cardEl, slotEl } = entry;
  if (!entry.visible || cardEl.hidden || !cardEl.isConnected || !slotEl.isConnected) return;
  if (cardEl.classList.contains(CARD_FULLSCREEN_CLASS)) return;

  const slotRect = slotEl.getBoundingClientRect();
  cardEl.style.top = `${slotRect.top - previewRect.top + scrollTop}px`;
  cardEl.style.left = `${slotRect.left - previewRect.left + scrollLeft}px`;
  cardEl.style.width = `${slotRect.width}px`;

  const measuredHeight = cardEl.offsetHeight;
  if (measuredHeight > 0) {
    entry.height = measuredHeight;
    const nextHeight = `${measuredHeight}px`;
    if (slotEl.style.height !== nextHeight) {
      slotEl.style.height = nextHeight;
    }
  }
}

function updateOverlayEntryVisibility(state: OverlayHostState): boolean {
  if (state.disposed) return false;
  let visibilityChanged = false;
  state.entries.forEach((entry) => {
    const claimed = entry.lastClaimedGeneration === state.generation;
    const visible = claimed && entry.slotEl.isConnected && isElementVisibleInLayout(entry.slotEl);
    entry.slotEl.tabIndex = visible ? 0 : -1;
    if (!visible) {
      resetEntryGuards(entry);
    }
    if (entry.visible !== visible) {
      entry.visible = visible;
      visibilityChanged = true;
    }
    entry.handle.setVisible(visible);
  });
  return visibilityChanged;
}

function layoutOverlayEntries(state: OverlayHostState): void {
  if (state.disposed) return;
  if (!state.previewEl.isConnected) {
    state.dispose();
    return;
  }
  // Re-evaluate slot visibility during relayout so ancestor display toggles (e.g. display:none
  // -> display:block) unhide cards and trigger lazy mounts even without mutations inside markdownBody.
  updateOverlayEntryVisibility(state);
  const previewRect = state.previewEl.getBoundingClientRect();
  const scrollTop = state.previewEl.scrollTop;
  const scrollLeft = state.previewEl.scrollLeft;
  state.markdownBody.querySelectorAll<HTMLElement>(`.${OVERLAY_SLOT_CLASS}`).forEach((slotEl) => {
    const slotKey = slotEl.getAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE);
    if (!slotKey) return;
    const entry = state.entries.get(slotKey);
    if (!entry || entry.slotEl !== slotEl) return;
    layoutOverlayEntry(state, entry, previewRect, scrollTop, scrollLeft);
  });
}

function syncOverlayEntryVisibility(state: OverlayHostState): void {
  if (updateOverlayEntryVisibility(state)) {
    state.syncLayout(true);
  }
}

function disposeOverlayState(state: OverlayHostState): void {
  if (state.disposed) return;
  state.disposed = true;
  if (state.releaseTimer !== null) {
    window.clearTimeout(state.releaseTimer);
    state.releaseTimer = null;
  }
  if (state.focusSettleTimer !== null) {
    window.clearTimeout(state.focusSettleTimer);
    state.focusSettleTimer = null;
  }
  if (state.layoutCancel) {
    state.layoutCancel();
    state.layoutCancel = null;
  }
  state.resizeObserver?.disconnect();
  state.resizeObserver = null;
  state.domObserver?.disconnect();
  state.domObserver = null;
  const ownerDocument = state.previewEl.ownerDocument;
  const view = ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  if (state.keydownListener) {
    ownerDocument?.removeEventListener('keydown', state.keydownListener);
    state.keydownListener = null;
  }
  if (state.focusInListener) {
    ownerDocument?.removeEventListener('focusin', state.focusInListener);
    state.focusInListener = null;
  }
  if (state.windowBlurListener) {
    view?.removeEventListener('blur', state.windowBlurListener);
    state.windowBlurListener = null;
  }
  if (state.windowFocusListener) {
    view?.removeEventListener('focus', state.windowFocusListener);
    state.windowFocusListener = null;
  }
  if (state.toggleListener) {
    state.previewEl.removeEventListener('toggle', state.toggleListener, true);
    state.toggleListener = null;
  }
  state.overlayGuardsArmed = false;
  state.suppressAfterGuardEntry = null;
  Array.from(state.entries.values()).forEach((entry) => {
    entry.handle.destroy();
    entry.cardEl.remove();
  });
  state.entries.clear();
  state.hostEl.remove();
  unregisterOverlayState(state);
  if (overlayHostStates.get(state.previewEl) === state) {
    overlayHostStates.delete(state.previewEl);
  }
}

function createOverlayHostState(
  previewEl: HTMLElement,
  markdownBody: HTMLElement,
): OverlayHostState {
  const view =
    previewEl.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  const computedPosition = view?.getComputedStyle(previewEl).position;
  if (!computedPosition || computedPosition === 'static') {
    previewEl.style.position = 'relative';
  }

  let hostEl: HTMLElement | null = null;
  Array.from(previewEl.children).forEach((child) => {
    if (!child.classList.contains(OVERLAY_HOST_CLASS)) return;
    if (hostEl) {
      child.remove();
      return;
    }
    hostEl = child as HTMLElement;
  });
  if (!hostEl) {
    hostEl = document.createElement('div');
    hostEl.className = OVERLAY_HOST_CLASS;
    previewEl.appendChild(hostEl);
  }

  const state: OverlayHostState = {
    previewEl,
    hostEl,
    markdownBody,
    entries: new Map(),
    generation: 0,
    pendingReleasedGeneration: 0,
    releaseTimer: null,
    focusSettleTimer: null,
    layoutCancel: null,
    resizeObserver: null,
    domObserver: null,
    keydownListener: null,
    focusInListener: null,
    windowBlurListener: null,
    windowFocusListener: null,
    toggleListener: null,
    overlayGuardsArmed: false,
    suppressAfterGuardEntry: null,
    syncedTheme: null,
    lastTabDirection: 1,
    disposed: false,
    syncLayout(immediate = false) {
      if (state.disposed) return;
      if (immediate) {
        if (state.layoutCancel) {
          state.layoutCancel();
          state.layoutCancel = null;
        }
        layoutOverlayEntries(state);
        return;
      }
      if (state.layoutCancel) return;
      state.layoutCancel = scheduleLayoutFrame(() => {
        state.layoutCancel = null;
        layoutOverlayEntries(state);
      });
    },
    syncVisibility() {
      syncOverlayEntryVisibility(state);
    },
    dispose() {
      disposeOverlayState(state);
    },
  };

  if (typeof ResizeObserver === 'function') {
    state.resizeObserver = new ResizeObserver(() => {
      if (state.disposed) return;
      if (!state.previewEl.isConnected) {
        state.dispose();
        return;
      }
      state.syncLayout();
    });
    state.resizeObserver.observe(previewEl);
    state.resizeObserver.observe(markdownBody);
  }

  const ownerDocument = previewEl.ownerDocument;
  if (ownerDocument) {
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Tab' ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        return;
      }
      state.lastTabDirection = event.shiftKey ? -1 : 1;
      if (
        event.shiftKey &&
        !state.disposed &&
        event.target instanceof HTMLElement &&
        !event.target.closest(`.${OVERLAY_HOST_CLASS}`)
      ) {
        prepareBackwardIframeEntry(state, event.target);
      }
    };
    state.keydownListener = onDocumentKeyDown;
    // Run in bubble phase so controls that call preventDefault() on Tab keep ownership of focus.
    ownerDocument.addEventListener('keydown', onDocumentKeyDown);

    const onDocumentFocusIn = (event: FocusEvent) => {
      if (state.disposed) return;
      const target = event.target as Element | null;
      if (!target) return;
      for (const entry of state.entries.values()) {
        const controls = entry.focusControls;
        if (!controls) continue;
        if (target === controls.beforeGuard || target === controls.afterGuard) {
          return;
        }
        if (target === controls.getIframe()) {
          armAllOverlayGuards(state, entry);
          return;
        }
      }
      if (isAnyOverlayIframeFocusTarget(state, target)) {
        return;
      }
      if (state.overlayGuardsArmed && !isAnyOverlayIframeFocusTarget(state, ownerDocument?.activeElement ?? null)) {
        disarmAllOverlayGuards(state);
      }
    };
    state.focusInListener = onDocumentFocusIn;
    ownerDocument.addEventListener('focusin', onDocumentFocusIn);
  }

  if (view) {
    const onWindowBlur = () => {
      if (state.disposed) return;
      const activeElement = ownerDocument?.activeElement;
      if (!activeElement || activeElement.tagName !== 'IFRAME') return;
      for (const entry of state.entries.values()) {
        if (entry.focusControls?.getIframe() === activeElement) {
          armAllOverlayGuards(state, entry);
          return;
        }
      }
    };
    state.windowBlurListener = onWindowBlur;
    view.addEventListener('blur', onWindowBlur);

    const onWindowFocus = () => {
      if (state.disposed || !state.overlayGuardsArmed) return;
      if (state.focusSettleTimer !== null) {
        window.clearTimeout(state.focusSettleTimer);
      }
      // Wait one tick so tabbing out of a sandbox iframe finishes focusing the guard before we
      // decide whether focus landed on non-focusable page background instead.
      state.focusSettleTimer = window.setTimeout(() => {
        state.focusSettleTimer = null;
        if (state.disposed || !state.overlayGuardsArmed) return;
        if (!isAnyOverlayIframeFocusTarget(state, ownerDocument?.activeElement ?? null)) {
          disarmAllOverlayGuards(state);
        }
      }, 0);
    };
    state.windowFocusListener = onWindowFocus;
    view.addEventListener('focus', onWindowFocus);
  }

  const onToggle = () => {
    if (state.disposed) return;
    state.syncVisibility();
    state.syncLayout();
  };
  state.toggleListener = onToggle;
  previewEl.addEventListener('toggle', onToggle, true);

  if (typeof MutationObserver === 'function') {
    state.domObserver = new MutationObserver((records) => {
      let shouldSyncVisibility = false;
      records.forEach((record) => {
        if (record.type !== 'attributes') return;
        const target = record.target as HTMLElement | null;
        if (!target) return;
        if (target.classList?.contains(OVERLAY_SLOT_CLASS)) {
          const slotKey = target.getAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE);
          if (slotKey) {
            const entry = state.entries.get(slotKey);
            if (entry && entry.slotEl === target) {
              entry.cardEl.classList.toggle(
                SOURCE_HOVER_ACTIVE_CLASS,
                target.classList.contains(SOURCE_HOVER_ACTIVE_CLASS),
              );
            }
          }
        }
        if (
          record.attributeName === 'open' ||
          record.attributeName === 'hidden' ||
          record.attributeName === 'style'
        ) {
          shouldSyncVisibility = true;
        } else if (
          record.attributeName === 'class' &&
          !isHoverOnlyClassMutation(record.oldValue, target.getAttribute('class'))
        ) {
          shouldSyncVisibility = true;
        }
      });
      if (shouldSyncVisibility) {
        state.syncVisibility();
      }
    });
    state.domObserver.observe(markdownBody, OVERLAY_DOM_OBSERVER_OPTIONS);
  }

  overlayHostStates.set(previewEl, state);
  registerOverlayState(state);
  return state;
}

function getOverlayHostState(previewEl: HTMLElement, markdownBody: HTMLElement): OverlayHostState {
  const existing = overlayHostStates.get(previewEl);
  if (!existing) {
    return createOverlayHostState(previewEl, markdownBody);
  }
  if (existing.disposed) {
    overlayHostStates.delete(previewEl);
    return createOverlayHostState(previewEl, markdownBody);
  }
  if (existing.markdownBody !== markdownBody) {
    existing.resizeObserver?.unobserve(existing.markdownBody);
    existing.markdownBody = markdownBody;
    existing.resizeObserver?.observe(markdownBody);
    existing.domObserver?.disconnect();
    existing.domObserver?.observe(markdownBody, OVERLAY_DOM_OBSERVER_OPTIONS);
  }
  if (existing.hostEl.parentElement !== previewEl) {
    previewEl.appendChild(existing.hostEl);
  }
  existing.resizeObserver?.observe(markdownBody);
  return existing;
}

function releaseOverlayGeneration(state: OverlayHostState, releasedGeneration: number): void {
  if (state.disposed) return;
  if (!state.previewEl.isConnected) {
    state.dispose();
    return;
  }
  if (releasedGeneration > state.pendingReleasedGeneration) {
    state.pendingReleasedGeneration = releasedGeneration;
  }
  if (state.releaseTimer !== null) return;
  state.releaseTimer = window.setTimeout(() => {
    state.releaseTimer = null;
    if (state.disposed) return;
    if (!state.previewEl.isConnected) {
      state.dispose();
      return;
    }
    const releasedBefore = state.pendingReleasedGeneration;
    Array.from(state.entries.entries()).forEach(([slotKey, entry]) => {
      if (entry.lastClaimedGeneration > releasedBefore) return;
      state.resizeObserver?.unobserve(entry.cardEl);
      entry.handle.destroy();
      entry.cardEl.remove();
      state.entries.delete(slotKey);
    });
    if (state.entries.size === 0) {
      state.dispose();
      return;
    }
    state.syncLayout();
  }, OVERLAY_RELEASE_DELAY_MS);
}

export function syncHtmlPreviewTheme(container: HTMLElement, theme: SandboxThemeMode): void {
  const normalized = normalizeSandboxTheme(theme);
  const handledCards = new Set<HTMLElement>();
  const applyTheme = (cardEl: HTMLElement) => {
    if (handledCards.has(cardEl)) return;
    handledCards.add(cardEl);
    cardHandles.get(cardEl)?.setTheme(normalized);
  };
  const previewEl = container.closest<HTMLElement>('.bytemd-preview');
  const overlayState = previewEl ? overlayHostStates.get(previewEl) : undefined;
  if (overlayState) {
    overlayState.syncedTheme = normalized;
  }
  overlayState?.hostEl.querySelectorAll<HTMLElement>('.vb-html-preview-card').forEach(applyTheme);
  container.querySelectorAll<HTMLElement>('.vb-html-preview-card').forEach(applyTheme);
}

interface OverlayPreviewBlock {
  codeEl: HTMLElement;
  preEl: HTMLElement;
  source: string;
  title: string;
  height: string;
  dark: string;
  signature: string;
  sourceStart: string | null;
  sourceEnd: string | null;
  orderIndex: number;
  context: OverlayContextInfo;
  matchedEntry: OverlayEntry | null;
  assignedSlotKey: string | null;
}

function buildOverlayNeighborSignature(element: Element | null): string | null {
  if (!element) return null;
  if (element.tagName === 'PRE') {
    const codeEl = element.querySelector<HTMLElement>('code[data-vb-html-preview="true"]');
    if (codeEl) {
      return `preview:${buildHtmlPreviewContentSignature(
        codeEl.textContent || '',
        (codeEl.getAttribute('data-vb-html-title') || '').trim(),
        codeEl.getAttribute('data-vb-html-height') || '',
        codeEl.getAttribute('data-vb-html-dark') || '',
      )}`;
    }
  }
  const text = element.textContent || '';
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${element.tagName}:${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

function findNearestPrecedingHeading(element: Element, container: HTMLElement): string | null {
  let current: Element | null = element;
  while (current && current !== container) {
    let sibling: Element | null = current.previousElementSibling;
    while (sibling) {
      if (/^H[1-6]$/.test(sibling.tagName)) {
        return buildOverlayNeighborSignature(sibling);
      }
      sibling = sibling.previousElementSibling;
    }
    current = current.parentElement;
  }
  return null;
}

function buildOverlayContextInfo(preEl: HTMLElement, container: HTMLElement): OverlayContextInfo {
  const ancestors: OverlayAncestorContext[] = [];
  let current: HTMLElement | null = preEl.parentElement;
  while (current && current !== container) {
    ancestors.push({
      tagName: current.tagName,
      prev: buildOverlayNeighborSignature(current.previousElementSibling),
      next: buildOverlayNeighborSignature(current.nextElementSibling),
    });
    current = current.parentElement;
  }
  return {
    prev: buildOverlayNeighborSignature(preEl.previousElementSibling),
    next: buildOverlayNeighborSignature(preEl.nextElementSibling),
    nearestHeading: findNearestPrecedingHeading(preEl, container),
    ancestors,
  };
}

function collectOverlayPreviewBlocks(container: HTMLElement): OverlayPreviewBlock[] {
  const codeNodes = Array.from(
    container.querySelectorAll<HTMLElement>('pre > code[data-vb-html-preview="true"]'),
  );
  const blocks: OverlayPreviewBlock[] = [];
  codeNodes.forEach((codeEl) => {
    const preEl = codeEl.parentElement;
    if (!preEl || !preEl.parentNode || preEl.closest('.vb-html-preview-card')) return;
    const source = codeEl.textContent || '';
    const title = (codeEl.getAttribute('data-vb-html-title') || '').trim();
    const height = codeEl.getAttribute('data-vb-html-height') || '';
    const dark = codeEl.getAttribute('data-vb-html-dark') || '';
    blocks.push({
      codeEl,
      preEl,
      source,
      title,
      height,
      dark,
      signature: buildHtmlPreviewContentSignature(source, title, height, dark),
      sourceStart: preEl.getAttribute(SOURCE_START_ATTRIBUTE),
      sourceEnd: preEl.getAttribute(SOURCE_END_ATTRIBUTE),
      orderIndex: blocks.length,
      context: buildOverlayContextInfo(preEl, container),
      matchedEntry: null,
      assignedSlotKey: null,
    });
  });
  return blocks;
}

interface OverlayMatchFlags {
  usePrev: boolean;
  useNext: boolean;
  useHeading: boolean;
  useAncestorPrev: boolean[];
  useAncestorNext: boolean[];
}

function hasContextVariation(values: Array<string | null>): boolean {
  return new Set(values).size > 1;
}

function buildOverlayMatchFlags(
  entries: OverlayEntry[],
  blocks: OverlayPreviewBlock[],
): OverlayMatchFlags {
  const contexts = [...entries.map((entry) => entry.context), ...blocks.map((block) => block.context)];
  const maxDepth = contexts.reduce((depth, context) => Math.max(depth, context.ancestors.length), 0);
  const useAncestorPrev: boolean[] = [];
  const useAncestorNext: boolean[] = [];
  for (let depth = 0; depth < maxDepth; depth += 1) {
    useAncestorPrev.push(hasContextVariation(contexts.map((ctx) => ctx.ancestors[depth]?.prev ?? null)));
    useAncestorNext.push(hasContextVariation(contexts.map((ctx) => ctx.ancestors[depth]?.next ?? null)));
  }
  return {
    usePrev: hasContextVariation(contexts.map((ctx) => ctx.prev)),
    useNext: hasContextVariation(contexts.map((ctx) => ctx.next)),
    useHeading: hasContextVariation(contexts.map((ctx) => ctx.nearestHeading)),
    useAncestorPrev,
    useAncestorNext,
  };
}

function scoreOverlayMatch(
  block: OverlayPreviewBlock,
  entry: OverlayEntry,
  flags: OverlayMatchFlags,
): number {
  let score = 0;
  if (flags.usePrev && block.context.prev === entry.context.prev) {
    // Boundary nulls still distinguish first/last children when other entries have siblings,
    // but carry lower weight than a real sibling or heading match.
    score += block.context.prev !== null ? 4 : 1;
  }
  if (flags.useNext && block.context.next === entry.context.next) {
    score += block.context.next !== null ? 4 : 1;
  }
  if (
    flags.useHeading &&
    block.context.nearestHeading !== null &&
    block.context.nearestHeading === entry.context.nearestHeading
  ) {
    score += 3;
  }
  const sharedDepth = Math.min(block.context.ancestors.length, entry.context.ancestors.length);
  for (let depth = 0; depth < sharedDepth; depth += 1) {
    const blockAnc = block.context.ancestors[depth];
    const entryAnc = entry.context.ancestors[depth];
    if (blockAnc.tagName !== entryAnc.tagName) continue;
    if (flags.useAncestorPrev[depth] && blockAnc.prev === entryAnc.prev) {
      score += blockAnc.prev !== null ? 2 : 1;
    }
    if (flags.useAncestorNext[depth] && blockAnc.next === entryAnc.next) {
      score += blockAnc.next !== null ? 2 : 1;
    }
  }
  return score;
}

function matchOverlayGroup(
  entries: OverlayEntry[],
  blocks: OverlayPreviewBlock[],
): Array<[OverlayPreviewBlock, OverlayEntry]> {
  const entryCount = entries.length;
  const blockCount = blocks.length;
  if (entryCount === 0 || blockCount === 0) return [];

  const flags = buildOverlayMatchFlags(entries, blocks);
  const scores = blocks.map((block) =>
    entries.map((entry) => scoreOverlayMatch(block, entry, flags)),
  );
  // Only anchor pairs that are mutually unique best context matches; editing an outside heading
  // to collide with another block's heading must preserve both existing instances in order.
  const isUniqueAnchor = (blockIndex: number, entryIndex: number): boolean => {
    const pairScore = scores[blockIndex][entryIndex];
    if (pairScore <= 0) return false;
    for (let e = 0; e < entryCount; e += 1) {
      if (e !== entryIndex && scores[blockIndex][e] >= pairScore) return false;
    }
    for (let b = 0; b < blockCount; b += 1) {
      if (b !== blockIndex && scores[b][entryIndex] >= pairScore) return false;
    }
    return true;
  };

  interface MatchCandidate {
    score: number;
    count: number;
    oldIndexSum: number;
    newIndexSum: number;
    pairs: Array<[number, number]>;
  }

  const empty: MatchCandidate = {
    score: 0,
    count: 0,
    oldIndexSum: 0,
    newIndexSum: 0,
    pairs: [],
  };
  const preferLaterOld = entryCount > blockCount;
  const memo = new Map<string, MatchCandidate>();
  const isBetter = (candidate: MatchCandidate, current: MatchCandidate): boolean => {
    if (candidate.score !== current.score) return candidate.score > current.score;
    if (candidate.count !== current.count) return candidate.count > current.count;
    if (candidate.oldIndexSum !== current.oldIndexSum) {
      return preferLaterOld
        ? candidate.oldIndexSum > current.oldIndexSum
        : candidate.oldIndexSum < current.oldIndexSum;
    }
    return candidate.newIndexSum < current.newIndexSum;
  };
  const solve = (blockIndex: number, entryIndex: number): MatchCandidate => {
    if (blockIndex >= blockCount || entryIndex >= entryCount) return empty;
    const key = `${blockIndex}:${entryIndex}`;
    const cached = memo.get(key);
    if (cached) return cached;
    const skipBlock = solve(blockIndex + 1, entryIndex);
    const skipEntry = solve(blockIndex, entryIndex + 1);
    let best = skipBlock;
    if (isBetter(skipEntry, best)) best = skipEntry;
    if (isUniqueAnchor(blockIndex, entryIndex)) {
      const restMatch = solve(blockIndex + 1, entryIndex + 1);
      const match: MatchCandidate = {
        score: restMatch.score + scores[blockIndex][entryIndex],
        count: restMatch.count + 1,
        oldIndexSum: restMatch.oldIndexSum + entryIndex,
        newIndexSum: restMatch.newIndexSum + blockIndex,
        pairs: [[blockIndex, entryIndex], ...restMatch.pairs],
      };
      if (isBetter(match, best)) best = match;
    }
    memo.set(key, best);
    return best;
  };

  const anchoredPairs = solve(0, 0).pairs;
  const finalPairs: Array<[number, number]> = [];
  let prevBlock = 0;
  let prevEntry = 0;

  const pairGap = (blockEnd: number, entryEnd: number) => {
    const gapBlocks = blockEnd - prevBlock;
    const gapEntries = entryEnd - prevEntry;
    const matchLen = Math.min(gapBlocks, gapEntries);
    const entryOffset = gapEntries > gapBlocks ? gapEntries - matchLen : 0;
    for (let offset = 0; offset < matchLen; offset += 1) {
      finalPairs.push([prevBlock + offset, prevEntry + entryOffset + offset]);
    }
  };

  anchoredPairs.forEach(([blockIndex, entryIndex]) => {
    pairGap(blockIndex, entryIndex);
    finalPairs.push([blockIndex, entryIndex]);
    prevBlock = blockIndex + 1;
    prevEntry = entryIndex + 1;
  });
  pairGap(blockCount, entryCount);

  return finalPairs.map(([blockIndex, entryIndex]) => [blocks[blockIndex], entries[entryIndex]]);
}

function matchOverlayBlocks(state: OverlayHostState, blocks: OverlayPreviewBlock[]): void {
  const entriesBySignature = new Map<string, OverlayEntry[]>();
  state.entries.forEach((entry) => {
    const list = entriesBySignature.get(entry.signature);
    if (list) list.push(entry);
    else entriesBySignature.set(entry.signature, [entry]);
  });
  entriesBySignature.forEach((entries) => {
    entries.sort((left, right) => left.orderIndex - right.orderIndex);
  });

  const blocksBySignature = new Map<string, OverlayPreviewBlock[]>();
  blocks.forEach((block) => {
    const list = blocksBySignature.get(block.signature);
    if (list) list.push(block);
    else blocksBySignature.set(block.signature, [block]);
  });
  blocksBySignature.forEach((blockGroup, signature) => {
    const entryGroup = entriesBySignature.get(signature);
    if (!entryGroup || entryGroup.length === 0) return;
    matchOverlayGroup(entryGroup, blockGroup).forEach(([block, entry]) => {
      block.matchedEntry = entry;
    });
  });
}

function assignOverlaySlotKeys(state: OverlayHostState, blocks: OverlayPreviewBlock[]): void {
  const usedKeys = new Set(state.entries.keys());
  const nextOccurrenceBySignature = new Map<string, number>();
  blocks.forEach((block) => {
    if (block.matchedEntry) {
      block.assignedSlotKey = block.matchedEntry.slotKey;
      return;
    }
    let occurrence = nextOccurrenceBySignature.get(block.signature) ?? 0;
    let slotKey = `${block.signature}#${occurrence}`;
    while (usedKeys.has(slotKey)) {
      occurrence += 1;
      slotKey = `${block.signature}#${occurrence}`;
    }
    usedKeys.add(slotKey);
    nextOccurrenceBySignature.set(block.signature, occurrence + 1);
    block.assignedSlotKey = slotKey;
  });
}

function enhanceOverlayHtmlPreviewBlocks(
  container: HTMLElement,
  previewEl: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: EnhanceHtmlPreviewOptions,
): () => void {
  const state = getOverlayHostState(previewEl, container);
  const effectiveTheme = state.syncedTheme ?? normalizeSandboxTheme(initialTheme);
  const generation = state.generation + 1;
  state.generation = generation;

  Array.from(state.entries.entries()).forEach(([slotKey, entry]) => {
    if (entry.cardEl.isConnected) return;
    state.resizeObserver?.unobserve(entry.cardEl);
    entry.handle.destroy();
    entry.cardEl.remove();
    state.entries.delete(slotKey);
  });

  const blocks = collectOverlayPreviewBlocks(container);
  matchOverlayBlocks(state, blocks);
  assignOverlaySlotKeys(state, blocks);

  blocks.forEach((block) => {
    const { preEl, codeEl, matchedEntry } = block;
    const slotKey = block.assignedSlotKey;
    if (!slotKey) return;

    const slotEl = document.createElement('div');
    slotEl.className = OVERLAY_SLOT_CLASS;
    slotEl.setAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE, slotKey);
    if (block.sourceStart && block.sourceEnd) {
      slotEl.setAttribute(SOURCE_START_ATTRIBUTE, block.sourceStart);
      slotEl.setAttribute(SOURCE_END_ATTRIBUTE, block.sourceEnd);
    }
    preEl.replaceWith(slotEl);
    const visible = isElementVisibleInLayout(slotEl);
    slotEl.tabIndex = visible ? 0 : -1;

    if (matchedEntry) {
      matchedEntry.slotEl = slotEl;
      matchedEntry.lastClaimedGeneration = generation;
      matchedEntry.signature = block.signature;
      matchedEntry.orderIndex = block.orderIndex;
      matchedEntry.context = block.context;
      matchedEntry.visible = visible;
      if (!visible) {
        resetEntryGuards(matchedEntry);
      }
      applySourceRangeAttributes(
        matchedEntry.cardEl,
        block.sourceStart,
        block.sourceEnd,
        Boolean(options?.preserveSourceLineAttributes),
      );
      matchedEntry.cardEl.classList.remove(SOURCE_HOVER_ACTIVE_CLASS);
      matchedEntry.handle.setTheme(effectiveTheme);
      matchedEntry.handle.setVisible(visible);
      if (visible) {
        syncEntryGuardsWithArmedState(state, matchedEntry);
      }
      if (matchedEntry.height > 0) {
        slotEl.style.height = `${matchedEntry.height}px`;
      }
      bindOverlaySlot(slotEl, matchedEntry, state);
      return;
    }

    let entryRef: OverlayEntry | null = null;
    // Overlay cards stay alive across unrelated edits, so keep dark-adapt state local to each card
    // instance instead of sharing positional prefStore keys with deleted or newly appended blocks.
    const { cardEl, handle } = createHtmlPreviewCard(codeEl, effectiveTheme, {
      ...options,
      lazy: options?.lazy !== false,
      debounceMs: options?.debounceMs ?? 0,
      enableSourceAndCopy: Boolean(options?.enableSourceAndCopy),
      prefStore: undefined,
      prefKey: undefined,
      lazyRoot: options?.lazyRoot ?? previewEl,
      initiallyVisible: visible,
      manageFocusOrder: true,
      onIframeFocusReady: () => {
        if (entryRef) {
          syncEntryGuardsWithArmedState(state, entryRef);
        }
      },
      onIframeFocusReset: () => {
        if (
          state.overlayGuardsArmed &&
          !isAnyOverlayIframeFocusTarget(
            state,
            previewEl.ownerDocument?.activeElement ?? null,
          )
        ) {
          disarmAllOverlayGuards(state);
        }
      },
      onLayoutChange: () => state.syncLayout(),
    });
    applySourceRangeAttributes(
      cardEl,
      block.sourceStart,
      block.sourceEnd,
      Boolean(options?.preserveSourceLineAttributes),
    );
    cardHandles.set(cardEl, handle);
    state.hostEl.appendChild(cardEl);

    const entry: OverlayEntry = {
      slotKey,
      signature: block.signature,
      cardEl,
      handle,
      focusControls: cardFocusControls.get(cardEl) ?? null,
      slotEl,
      height: 0,
      lastClaimedGeneration: generation,
      orderIndex: block.orderIndex,
      context: block.context,
      visible,
    };
    entryRef = entry;
    state.entries.set(slotKey, entry);
    syncEntryGuardsWithArmedState(state, entry);
    state.resizeObserver?.observe(cardEl);
    bindOverlayGuards(entry, state);
    bindOverlaySlot(slotEl, entry, state);
    bindOverlayCardFocus(cardEl, entry, state);
  });

  state.entries.forEach((entry) => {
    if (entry.lastClaimedGeneration === generation) return;
    entry.visible = false;
    entry.slotEl.tabIndex = -1;
    resetEntryGuards(entry);
    entry.handle.setVisible(false);
  });

  state.resizeObserver?.observe(container);
  state.syncLayout(true);

  return () => {
    if (!previewEl.isConnected || !container.isConnected) {
      state.dispose();
      return;
    }
    releaseOverlayGeneration(state, generation);
  };
}

function enhanceInlineHtmlPreviewBlocks(
  container: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: EnhanceHtmlPreviewOptions,
): () => void {
  const handles: HtmlPreviewCardHandle[] = [];
  const prefStore = getPrefStore(
    container,
    options?.prefScopeSelector ?? '#write, .document-viewer, .editor-wrapper',
  );
  const codeNodes = container.querySelectorAll<HTMLElement>(
    'pre > code[data-vb-html-preview="true"]',
  );

  codeNodes.forEach((codeEl, index) => {
    const preEl = codeEl.parentElement;
    if (!preEl || !preEl.parentNode || preEl.closest('.vb-html-preview-card')) {
      return;
    }

    const prefKey = buildCardPrefKey(
      index,
      (codeEl.getAttribute('data-vb-html-title') || '').trim(),
      codeEl.textContent || '',
    );
    const { cardEl, handle } = createHtmlPreviewCard(codeEl, initialTheme, {
      ...options,
      lazy: options?.lazy !== false,
      debounceMs: options?.debounceMs ?? 0,
      enableSourceAndCopy: Boolean(options?.enableSourceAndCopy),
      prefStore,
      prefKey,
      lazyRoot: options?.lazyRoot ?? null,
    });

    if (options?.preserveSourceLineAttributes) {
      const sourceStart = preEl.getAttribute('data-vb-source-start');
      const sourceEnd = preEl.getAttribute('data-vb-source-end');
      if (sourceStart && sourceEnd) {
        cardEl.setAttribute('data-vb-source-start', sourceStart);
        cardEl.setAttribute('data-vb-source-end', sourceEnd);
      }
    }

    cardHandles.set(cardEl, handle);
    handles.push(handle);
    preEl.replaceWith(cardEl);
  });

  return () => {
    handles.forEach((handle) => handle.destroy());
  };
}

export function enhanceHtmlPreviewBlocks(
  container: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: EnhanceHtmlPreviewOptions,
): () => void {
  if (options?.persistentOverlay === true) {
    const previewEl = container.closest<HTMLElement>('.bytemd-preview');
    if (previewEl) {
      return enhanceOverlayHtmlPreviewBlocks(container, previewEl, initialTheme, options);
    }
  }
  return enhanceInlineHtmlPreviewBlocks(container, initialTheme, options);
}

function extractHastText(node: any): string {
  if (!node) return '';
  if (node.type === 'text' && typeof node.value === 'string') {
    return node.value;
  }
  if (!Array.isArray(node.children)) {
    return '';
  }
  return node.children.map((child: any) => extractHastText(child)).join('');
}

// Tag verified markdown fences with a per-file cryptographic sentinel so forged raw HTML attributes
// can never promote arbitrary markup into sandboxed html-preview cards after sanitization.
export function remarkHtmlPreviewMeta(parseMarkdown?: MarkdownParser) {
  return () => (tree: any, file: any) => {
    let previewMap: Map<string, AstHtmlPreviewEntry> | null = null;
    let nonce = '';
    let seq = 0;

    visitTree(tree, 'code', (node: any) => {
      if (!isHtmlPreviewLanguage(node.lang)) return;
      if (!previewMap) {
        previewMap = new Map();
        nonce = createHandshakeToken();
        if (file) {
          file.data = file.data || {};
          file.data.vbHtmlPreviewMap = previewMap;
        }
      }
      const meta = parseHtmlPreviewMeta(extractRawFenceMeta(file?.value, node), {
        parseMarkdown,
      });
      const source = typeof node.value === 'string' ? node.value : '';
      const key = `${VB_HTML_PREVIEW_SENTINEL_PREFIX}${nonce}:${seq}`;
      seq += 1;
      previewMap.set(key, {
        title: meta.title,
        height: meta.height,
        dark: meta.dark,
        source,
      });
      node.lang = HTML_PREVIEW_LANGUAGE;
      node.value = `${key}\n${source}`;
    });
  };
}

export function rehypeHtmlPreviewBlocks(summary: boolean) {
  return () => (tree: any, file: any) => {
    const previewMap: Map<string, AstHtmlPreviewEntry> | undefined = file?.data?.vbHtmlPreviewMap;
    if (!previewMap || previewMap.size === 0) {
      return;
    }

    visitTree(tree, 'element', (node: any) => {
      if (node.tagName !== 'pre' || !Array.isArray(node.children)) return;
      const codeNode = node.children.find(
        (child: any) => child?.type === 'element' && child?.tagName === 'code',
      );
      if (!codeNode) return;

      const fullText = extractHastText(codeNode);
      if (!fullText.startsWith(VB_HTML_PREVIEW_SENTINEL_PREFIX)) {
        return;
      }
      const newlineIdx = fullText.indexOf('\n');
      const sentinelKey = newlineIdx === -1 ? fullText : fullText.slice(0, newlineIdx);
      const entry = previewMap.get(sentinelKey);
      if (!entry) {
        return;
      }
      previewMap.delete(sentinelKey);

      if (summary) {
        node.tagName = 'div';
        node.properties = {
          className: ['vb-html-preview-summary'],
        };
        node.children = [
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['vb-html-preview-summary-badge'] },
            children: [{ type: 'text', value: 'HTML 演示' }],
          },
          {
            type: 'element',
            tagName: 'span',
            properties: { className: ['vb-html-preview-summary-text'] },
            children: [{ type: 'text', value: buildHtmlPreviewPlaceholderText(entry.title) }],
          },
        ];
        return;
      }

      codeNode.properties = {
        ...(codeNode.properties || {}),
        className: [`language-${HTML_PREVIEW_LANGUAGE}`],
        'data-vb-html-preview': 'true',
        ...(entry.title ? { 'data-vb-html-title': entry.title } : {}),
        ...(entry.height ? { 'data-vb-html-height': String(entry.height) } : {}),
        ...(entry.dark ? { 'data-vb-html-dark': entry.dark } : {}),
      };
      codeNode.children = [{ type: 'text', value: entry.source }];

      const preClasses = Array.isArray(node.properties?.className) ? node.properties.className : [];
      node.properties = {
        ...(node.properties || {}),
        className: Array.from(new Set([...preClasses, 'vb-html-preview-pre'])),
      };
    });
  };
}

const HTML_PREVIEW_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="none" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="2"/><path stroke="currentColor" stroke-width="2" d="M3 9h18"/><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m10 13-2 2 2 2m4-4 2 2-2 2"/></svg>';

const HTML_PREVIEW_BASIC_TEMPLATE = [
  '```html-preview title="交互预览" height=360 dark="auto"',
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '  <meta charset="utf-8" />',
  '  <style>',
  '    body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; }',
  '    button { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; cursor: pointer; }',
  '  </style>',
  '</head>',
  '<body>',
  '  <button id="btn">点击计数：0</button>',
  '  <script>',
  '    let count = 0;',
  '    const btn = document.getElementById("btn");',
  '    btn.addEventListener("click", () => {',
  '      count += 1;',
  '      btn.textContent = "点击计数：" + count;',
  '    });',
  '  </script>',
  '</body>',
  '</html>',
  '```',
].join('\n');

const HTML_PREVIEW_THEMED_TEMPLATE = [
  '```html-preview title="暗色自适应预览" height=360 dark="auto"',
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '  <meta charset="utf-8" />',
  '  <style>',
  '    :root {',
  '      color-scheme: light dark;',
  '      --bg: var(--vb-bg, #f8fafc);',
  '      --panel: var(--vb-surface, #ffffff);',
  '      --text: var(--vb-ink, #0f172a);',
  '      --border: var(--vb-border, #e2e8f0);',
  '    }',
  '    html[data-theme="dark"] {',
  '      --bg: var(--vb-bg, #0b1120);',
  '      --panel: var(--vb-surface, #111827);',
  '      --text: var(--vb-ink, #e2e8f0);',
  '      --border: var(--vb-border, rgba(148, 163, 184, 0.24));',
  '    }',
  '    body { margin: 0; padding: 20px; background: var(--bg); color: var(--text); font-family: system-ui, sans-serif; }',
  '    .card { padding: 16px; border-radius: 12px; background: var(--panel); border: 1px solid var(--border); }',
  '  </style>',
  '</head>',
  '<body>',
  '  <div class="card">Hello HTML Preview</div>',
  '</body>',
  '</html>',
  '```',
].join('\n');

export function createHtmlPreviewEditorActions(): NonNullable<MarkdownBytemdPlugin['actions']> {
  return [
    {
      title: 'HTML 预览',
      icon: HTML_PREVIEW_ICON,
      cheatsheet: '```html-preview',
      handler: {
        type: 'dropdown',
        actions: [
          {
            title: '交互演示卡片',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                const { editor, codemirror } = ctx;
                const line = appendEditorBlock(ctx, HTML_PREVIEW_BASIC_TEMPLATE);
                editor.setSelection(codemirror.Pos(line + 1, 0), codemirror.Pos(line + 1, 0));
                editor.focus();
              },
            },
          },
          {
            title: '暗色自适应卡片',
            handler: {
              type: 'action',
              click: (ctx: any) => {
                const { editor, codemirror } = ctx;
                const line = appendEditorBlock(ctx, HTML_PREVIEW_THEMED_TEMPLATE);
                editor.setSelection(codemirror.Pos(line + 1, 0), codemirror.Pos(line + 1, 0));
                editor.focus();
              },
            },
          },
        ],
      },
    },
  ];
}

export function createHtmlPreviewPlugin(options?: HtmlPreviewPluginOptions): MarkdownBytemdPlugin {
  const summary = Boolean(options?.summary);
  const themeMode = normalizeSandboxTheme(options?.themeMode);

  return {
    remark: (processor) => processor.use(remarkHtmlPreviewMeta(options?.parseMarkdown) as any),
    rehype: (processor) => processor.use(rehypeHtmlPreviewBlocks(summary) as any),
    viewerEffect: summary
      ? undefined
      : ({ markdownBody }) => enhanceHtmlPreviewBlocks(markdownBody, themeMode, options),
    ...(options?.withActions ? { actions: createHtmlPreviewEditorActions() } : {}),
  };
}
