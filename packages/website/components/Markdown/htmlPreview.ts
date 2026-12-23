import type { BytemdPlugin } from 'bytemd';
import { visit } from 'unist-util-visit';
import { acquireBodyScrollLock } from '../../utils/bodyScrollLock';
import {
  HTML_PREVIEW_LANGUAGE,
  buildHtmlPreviewPlaceholderText,
  extractRawFenceMeta,
  isHtmlPreviewLanguage,
  parseHtmlPreviewMeta,
} from '../../utils/htmlPreviewMeta';
import {
  HTML_SANDBOX_HOST_PATH,
  SandboxDarkAdaptMode,
  SandboxThemeMode,
  clampSandboxHeight,
  normalizeSandboxDarkAdapt,
  normalizeSandboxTheme,
} from '../../utils/htmlSandbox';
import {
  observeHostSandboxThemeTokens,
  readHostSandboxThemeTokens,
} from '../../utils/sandboxThemeTokens';

const DEFAULT_INITIAL_HEIGHT = 320;

interface HtmlPreviewCardHandle {
  setTheme: (theme: SandboxThemeMode) => void;
  destroy: () => void;
}

interface PersistedDarkAdaptEntry {
  declaredDark: SandboxDarkAdaptMode;
  override: SandboxDarkAdaptMode;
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

function getPrefStore(container: HTMLElement): Map<string, PersistedDarkAdaptEntry> {
  const scope = container.closest('#write, .document-viewer') || container;
  let store = persistedDarkAdaptPrefs.get(scope);
  if (!store) {
    store = new Map();
    persistedDarkAdaptPrefs.set(scope, store);
  }
  return store;
}

function createHandshakeToken(): string {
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

function createHtmlPreviewCard(
  codeEl: HTMLElement,
  initialTheme: SandboxThemeMode,
  options: {
    lazy: boolean;
    debounceMs: number;
    prefStore?: Map<string, PersistedDarkAdaptEntry>;
    prefKey?: string;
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
  let isFullscreen = false;
  let destroyed = false;

  let activeIframe: HTMLIFrameElement | null = null;
  let activeToken = '';
  let activeInitPort: MessagePort | null = null;
  let activeLivePort: MessagePort | null = null;
  let observer: IntersectionObserver | null = null;
  let debounceTimer: number | null = null;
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
  loadingEl.textContent = '加载交互预览中...';
  stageEl.appendChild(loadingEl);

  cardEl.appendChild(toolbarEl);
  cardEl.appendChild(stageEl);

  const closePort = (port: MessagePort | null) => {
    if (!port) return;
    port.onmessage = null;
    try {
      port.close();
    } catch {
      // Ignore already-closed ports.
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
    cardEl.classList.toggle('vb-html-preview-card--fullscreen', nextFullscreen);
    if (nextFullscreen) {
      stageEl.style.removeProperty('height');
      releaseScrollLock = acquireBodyScrollLock();
      document.addEventListener('keydown', onEscapeKey);
      if (!activeIframe) {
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
      initChannel.port1.postMessage({
        type: 'vb-sandbox-render',
        html: source,
        theme: currentTheme,
        darkAdapt: currentDarkAdapt,
        tokens: readHostSandboxThemeTokens(),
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
      liveChannel.port1.postMessage({
        type: 'vb-sandbox-theme',
        theme: currentTheme,
        darkAdapt: currentDarkAdapt,
        tokens: readHostSandboxThemeTokens(),
      });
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
      activeLivePort.postMessage({
        type: 'vb-sandbox-theme',
        theme: currentTheme,
        darkAdapt: currentDarkAdapt,
        tokens: readHostSandboxThemeTokens(),
      });
    }
  });

  resetBtn.addEventListener('click', () => {
    mountSandbox();
  });

  fullscreenBtn.addEventListener('click', () => {
    setFullscreen(!isFullscreen);
  });

  window.addEventListener('message', onWindowMessage);
  const stopObservingTokens = observeHostSandboxThemeTokens((tokens) => {
    if (destroyed || !activeLivePort) return;
    activeLivePort.postMessage({
      type: 'vb-sandbox-theme',
      theme: currentTheme,
      darkAdapt: currentDarkAdapt,
      tokens,
    });
  });

  const scheduleMount = () => {
    if (destroyed) return;
    if (options.lazy && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            mountSandbox();
          }
        },
        { rootMargin: '200px 0px' },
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
        activeLivePort.postMessage({
          type: 'vb-sandbox-theme',
          theme: normalized,
          darkAdapt: currentDarkAdapt,
          tokens: readHostSandboxThemeTokens(),
        });
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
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

export function syncHtmlPreviewTheme(container: HTMLElement, theme: SandboxThemeMode): void {
  const normalized = normalizeSandboxTheme(theme);
  container.querySelectorAll<HTMLElement>('.vb-html-preview-card').forEach((cardEl) => {
    cardHandles.get(cardEl)?.setTheme(normalized);
  });
}

export function enhanceHtmlPreviewBlocks(
  container: HTMLElement,
  initialTheme: SandboxThemeMode,
  options?: { lazy?: boolean; debounceMs?: number },
): () => void {
  const handles: HtmlPreviewCardHandle[] = [];
  const prefStore = getPrefStore(container);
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
      lazy: options?.lazy !== false,
      debounceMs: options?.debounceMs ?? 0,
      prefStore,
      prefKey,
    });
    cardHandles.set(cardEl, handle);
    handles.push(handle);
    preEl.replaceWith(cardEl);
  });

  return () => {
    handles.forEach((handle) => handle.destroy());
  };
}

interface AstHtmlPreviewEntry {
  title?: string;
  height?: number;
  dark?: SandboxDarkAdaptMode;
  source: string;
}

const VB_HTML_PREVIEW_SENTINEL_PREFIX = '__VB_HTML_PREVIEW__:';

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

function remarkHtmlPreviewMeta() {
  return () => (tree: any, file: any) => {
    let previewMap: Map<string, AstHtmlPreviewEntry> | null = null;
    let nonce = '';
    let seq = 0;

    visit(tree, 'code', (node: any) => {
      if (!isHtmlPreviewLanguage(node.lang)) return;
      if (!previewMap) {
        previewMap = new Map();
        nonce = createHandshakeToken();
        if (file) {
          file.data = file.data || {};
          file.data.vbHtmlPreviewMap = previewMap;
        }
      }
      const meta = parseHtmlPreviewMeta(extractRawFenceMeta(file?.value, node));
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

function rehypeHtmlPreviewBlocks(summary: boolean) {
  return () => (tree: any, file: any) => {
    const previewMap: Map<string, AstHtmlPreviewEntry> | undefined =
      file?.data?.vbHtmlPreviewMap;
    if (!previewMap || previewMap.size === 0) {
      return;
    }

    visit(tree, 'element', (node: any) => {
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

      const preClasses = Array.isArray(node.properties?.className)
        ? node.properties.className
        : [];
      node.properties = {
        ...(node.properties || {}),
        className: Array.from(new Set([...preClasses, 'vb-html-preview-pre'])),
      };
    });
  };
}

export function htmlPreviewPlugin(options?: {
  themeMode?: SandboxThemeMode;
  summary?: boolean;
  lazy?: boolean;
  debounceMs?: number;
}): BytemdPlugin {
  const summary = Boolean(options?.summary);
  const themeMode = normalizeSandboxTheme(options?.themeMode);

  return {
    remark: (processor) => processor.use(remarkHtmlPreviewMeta() as any),
    rehype: (processor) => processor.use(rehypeHtmlPreviewBlocks(summary) as any),
    viewerEffect: summary
      ? undefined
      : ({ markdownBody }) =>
          enhanceHtmlPreviewBlocks(markdownBody, themeMode, {
            lazy: options?.lazy,
            debounceMs: options?.debounceMs,
          }),
  };
}
