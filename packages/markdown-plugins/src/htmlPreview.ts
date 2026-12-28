import type { MarkdownBytemdPlugin } from './types.js';
import { visitTree } from './unist.js';
import {
  HTML_PREVIEW_LANGUAGE,
  HTML_SANDBOX_HOST_PATH,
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

export * from './htmlPreviewMeta.js';

const DEFAULT_INITIAL_HEIGHT = 320;
const VB_HTML_PREVIEW_SENTINEL_PREFIX = '__VB_HTML_PREVIEW__:';
const OVERLAY_HOST_CLASS = 'vb-html-preview-overlay-host';
const OVERLAY_SLOT_CLASS = 'vb-html-preview-slot';
const OVERLAY_SLOT_KEY_ATTRIBUTE = 'data-vb-html-slot-key';
const OVERLAY_RELEASE_DELAY_MS = 80;
const CARD_FULLSCREEN_CLASS = 'vb-html-preview-card--fullscreen';
const SOURCE_START_ATTRIBUTE = 'data-vb-source-start';
const SOURCE_END_ATTRIBUTE = 'data-vb-source-end';
const SOURCE_HOVER_ACTIVE_CLASS = 'vb-source-hover-active';

export interface HtmlPreviewCardHandle {
  setTheme: (theme: SandboxThemeMode) => void;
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

const cardHandles = new WeakMap<HTMLElement, HtmlPreviewCardHandle>();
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
      activeIframe.remove();
      activeIframe = null;
    }
  };

  const mountSandbox = () => {
    if (destroyed) return;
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
    iframe.src = HTML_SANDBOX_HOST_PATH;

    activeIframe = iframe;
    stageEl.appendChild(iframe);
  };

  const setSourceVisible = (nextVisible: boolean) => {
    if (!sourceWrapEl || !sourceBtn) return;
    showingSource = nextVisible;
    stageEl.hidden = nextVisible;
    sourceWrapEl.hidden = !nextVisible;
    cardEl.dataset.vbHtmlMode = nextVisible ? 'source' : 'preview';
    const nextLabel = nextVisible ? '返回预览' : '查看源码';
    sourceBtn.textContent = nextLabel;
    sourceBtn.title = nextLabel;
    sourceBtn.setAttribute('aria-label', nextLabel);
    sourceBtn.setAttribute('aria-pressed', nextVisible ? 'true' : 'false');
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
      if (!activeIframe) {
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
          debounceTimer = null;
        }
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
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    mountSandbox();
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
    if (destroyed) return;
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

  if (options.debounceMs > 0) {
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      scheduleMount();
    }, options.debounceMs);
  } else {
    scheduleMount();
  }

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
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (copyFeedbackTimer !== null) {
        window.clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (isFullscreen) {
        setFullscreen(false);
      }
      stopObservingTokens();
      window.removeEventListener('message', onWindowMessage);
      document.removeEventListener('keydown', onEscapeKey);
      teardownSandbox();
      cardHandles.delete(cardEl);
    },
  };

  return { cardEl, handle };
}

interface OverlayEntry {
  slotKey: string;
  cardEl: HTMLElement;
  handle: HtmlPreviewCardHandle;
  slotEl: HTMLElement;
  height: number;
  lastClaimedGeneration: number;
}

interface OverlayHostState {
  previewEl: HTMLElement;
  hostEl: HTMLElement;
  markdownBody: HTMLElement;
  entries: Map<string, OverlayEntry>;
  generation: number;
  pendingReleasedGeneration: number;
  releaseTimer: number | null;
  layoutCancel: (() => void) | null;
  resizeObserver: ResizeObserver | null;
  hoverObserver: MutationObserver | null;
  disposed: boolean;
  syncLayout: (immediate?: boolean) => void;
  dispose: () => void;
}

const overlayHostStates = new WeakMap<HTMLElement, OverlayHostState>();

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

function layoutOverlayEntry(
  state: OverlayHostState,
  entry: OverlayEntry,
  previewRect: DOMRect,
  scrollTop: number,
  scrollLeft: number,
): void {
  const { cardEl, slotEl } = entry;
  if (!cardEl.isConnected || !slotEl.isConnected) return;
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

function layoutOverlayEntries(state: OverlayHostState): void {
  if (state.disposed) return;
  if (!state.previewEl.isConnected) {
    state.dispose();
    return;
  }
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

function disposeOverlayState(state: OverlayHostState): void {
  if (state.disposed) return;
  state.disposed = true;
  if (state.releaseTimer !== null) {
    window.clearTimeout(state.releaseTimer);
    state.releaseTimer = null;
  }
  if (state.layoutCancel) {
    state.layoutCancel();
    state.layoutCancel = null;
  }
  state.resizeObserver?.disconnect();
  state.resizeObserver = null;
  state.hoverObserver?.disconnect();
  state.hoverObserver = null;
  Array.from(state.entries.values()).forEach((entry) => {
    entry.handle.destroy();
    entry.cardEl.remove();
  });
  state.entries.clear();
  state.hostEl.remove();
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
    layoutCancel: null,
    resizeObserver: null,
    hoverObserver: null,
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

  if (typeof MutationObserver === 'function') {
    state.hoverObserver = new MutationObserver((records) => {
      records.forEach((record) => {
        if (record.type !== 'attributes') return;
        const target = record.target as HTMLElement | null;
        if (!target?.classList?.contains(OVERLAY_SLOT_CLASS)) return;
        const slotKey = target.getAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE);
        if (!slotKey) return;
        const entry = state.entries.get(slotKey);
        if (!entry || entry.slotEl !== target) return;
        entry.cardEl.classList.toggle(
          SOURCE_HOVER_ACTIVE_CLASS,
          target.classList.contains(SOURCE_HOVER_ACTIVE_CLASS),
        );
      });
    });
    state.hoverObserver.observe(markdownBody, {
      attributes: true,
      attributeFilter: ['class'],
      subtree: true,
    });
  }

  overlayHostStates.set(previewEl, state);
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
    existing.hoverObserver?.disconnect();
    existing.hoverObserver?.observe(markdownBody, {
      attributes: true,
      attributeFilter: ['class'],
      subtree: true,
    });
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
  overlayState?.hostEl.querySelectorAll<HTMLElement>('.vb-html-preview-card').forEach(applyTheme);
  container.querySelectorAll<HTMLElement>('.vb-html-preview-card').forEach(applyTheme);
}

function enhanceOverlayHtmlPreviewBlocks(
  container: HTMLElement,
  previewEl: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: EnhanceHtmlPreviewOptions,
): () => void {
  const state = getOverlayHostState(previewEl, container);
  const generation = state.generation + 1;
  state.generation = generation;
  const prefStore = getPrefStore(
    container,
    options?.prefScopeSelector ?? '#write, .document-viewer, .editor-wrapper',
  );
  const codeNodes = container.querySelectorAll<HTMLElement>(
    'pre > code[data-vb-html-preview="true"]',
  );
  const occurrenceBySignature = new Map<string, number>();

  codeNodes.forEach((codeEl, index) => {
    const preEl = codeEl.parentElement;
    if (!preEl || !preEl.parentNode || preEl.closest('.vb-html-preview-card')) {
      return;
    }

    const source = codeEl.textContent || '';
    const title = (codeEl.getAttribute('data-vb-html-title') || '').trim();
    const height = codeEl.getAttribute('data-vb-html-height') || '';
    const dark = codeEl.getAttribute('data-vb-html-dark') || '';
    const contentSignature = buildHtmlPreviewContentSignature(source, title, height, dark);
    const occurrence = occurrenceBySignature.get(contentSignature) ?? 0;
    occurrenceBySignature.set(contentSignature, occurrence + 1);
    const slotKey = `${contentSignature}#${occurrence}`;
    const sourceStart = preEl.getAttribute(SOURCE_START_ATTRIBUTE);
    const sourceEnd = preEl.getAttribute(SOURCE_END_ATTRIBUTE);

    const slotEl = document.createElement('div');
    slotEl.className = OVERLAY_SLOT_CLASS;
    slotEl.setAttribute(OVERLAY_SLOT_KEY_ATTRIBUTE, slotKey);
    if (sourceStart && sourceEnd) {
      slotEl.setAttribute(SOURCE_START_ATTRIBUTE, sourceStart);
      slotEl.setAttribute(SOURCE_END_ATTRIBUTE, sourceEnd);
    }
    preEl.replaceWith(slotEl);

    const existing = state.entries.get(slotKey);
    if (existing && existing.cardEl.isConnected) {
      existing.slotEl = slotEl;
      existing.lastClaimedGeneration = generation;
      applySourceRangeAttributes(
        existing.cardEl,
        sourceStart,
        sourceEnd,
        Boolean(options?.preserveSourceLineAttributes),
      );
      existing.cardEl.classList.remove(SOURCE_HOVER_ACTIVE_CLASS);
      existing.handle.setTheme(initialTheme);
      if (existing.height > 0) {
        slotEl.style.height = `${existing.height}px`;
      }
      return;
    }
    if (existing) {
      state.resizeObserver?.unobserve(existing.cardEl);
      existing.handle.destroy();
      existing.cardEl.remove();
      state.entries.delete(slotKey);
    }

    const prefKey = buildCardPrefKey(index, title, source);
    const { cardEl, handle } = createHtmlPreviewCard(codeEl, initialTheme, {
      ...options,
      lazy: options?.lazy !== false,
      debounceMs: options?.debounceMs ?? 0,
      enableSourceAndCopy: Boolean(options?.enableSourceAndCopy),
      prefStore,
      prefKey,
      lazyRoot: options?.lazyRoot ?? previewEl,
      onLayoutChange: () => state.syncLayout(),
    });
    applySourceRangeAttributes(
      cardEl,
      sourceStart,
      sourceEnd,
      Boolean(options?.preserveSourceLineAttributes),
    );
    cardHandles.set(cardEl, handle);
    state.hostEl.appendChild(cardEl);

    const entry: OverlayEntry = {
      slotKey,
      cardEl,
      handle,
      slotEl,
      height: 0,
      lastClaimedGeneration: generation,
    };
    state.entries.set(slotKey, entry);
    state.resizeObserver?.observe(cardEl);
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

export function createHtmlPreviewPlugin(options?: HtmlPreviewPluginOptions): MarkdownBytemdPlugin {
  const summary = Boolean(options?.summary);
  const themeMode = normalizeSandboxTheme(options?.themeMode);

  return {
    remark: (processor) => processor.use(remarkHtmlPreviewMeta(options?.parseMarkdown) as any),
    rehype: (processor) => processor.use(rehypeHtmlPreviewBlocks(summary) as any),
    viewerEffect: summary
      ? undefined
      : ({ markdownBody }) => enhanceHtmlPreviewBlocks(markdownBody, themeMode, options),
  };
}
