import type { BytemdPlugin } from 'bytemd';
import { message } from 'antd';
import copy from 'copy-to-clipboard';
import { visit } from 'unist-util-visit';

export type AdminSandboxThemeMode = 'light' | 'dark';

const HTML_PREVIEW_LANGUAGE = 'html-preview';
const HTML_SANDBOX_HOST_PATH = '/sandbox/html-host';
const HTML_SANDBOX_MIN_HEIGHT = 180;
const HTML_SANDBOX_MAX_HEIGHT = 2400;
const DEFAULT_INITIAL_HEIGHT = 320;
const MAX_TITLE_LENGTH = 120;

interface HtmlPreviewMeta {
  title?: string;
  height?: number;
}

function normalizeThemeMode(theme: unknown): AdminSandboxThemeMode {
  return theme === 'dark' ? 'dark' : 'light';
}

function clampHeight(height: number): number {
  if (!Number.isFinite(height)) {
    return HTML_SANDBOX_MIN_HEIGHT;
  }
  return Math.min(HTML_SANDBOX_MAX_HEIGHT, Math.max(HTML_SANDBOX_MIN_HEIGHT, Math.ceil(height)));
}

function isHtmlPreviewLanguage(lang?: string | null): boolean {
  return typeof lang === 'string' && lang.trim().toLowerCase() === HTML_PREVIEW_LANGUAGE;
}

function parseHtmlPreviewMeta(meta?: string | null): HtmlPreviewMeta {
  const source = typeof meta === 'string' ? meta.trim() : '';
  if (!source) {
    return {};
  }

  const result: HtmlPreviewMeta = {};
  const quotedTitleMatch = source.match(
    /(?:^|\s)title=("((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/,
  );
  let rawTitle = '';
  if (quotedTitleMatch) {
    rawTitle = quotedTitleMatch[2] ?? quotedTitleMatch[3] ?? '';
  } else {
    const unquotedTitleMatch = source.match(/(?:^|\s)title=([^\s"']+)(?=\s|$)/);
    if (unquotedTitleMatch) {
      rawTitle = unquotedTitleMatch[1] || '';
    }
  }

  const normalizedTitle = rawTitle.replace(/\\(["'\\])/g, '$1').trim();
  if (normalizedTitle) {
    result.title = normalizedTitle.slice(0, MAX_TITLE_LENGTH);
  }

  const heightMatch = source.match(/(?:^|\s)height=(?:"(\d+)"|'(\d+)'|(\d+))(?=\s|$)/);
  if (heightMatch) {
    const digits = heightMatch[1] ?? heightMatch[2] ?? heightMatch[3] ?? '';
    const parsedHeight = Number.parseInt(digits, 10);
    if (Number.isFinite(parsedHeight) && parsedHeight > 0) {
      result.height = clampHeight(parsedHeight);
    }
  }

  return result;
}

function parseOptionalFixedHeight(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return clampHeight(parsed);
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

function createActionButton(label: string, action: string, pressed?: boolean): HTMLButtonElement {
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
  initialTheme: AdminSandboxThemeMode,
  debounceMs: number,
): { cardEl: HTMLElement; destroy: () => void } {
  const source = codeEl.textContent || '';
  const title = (codeEl.getAttribute('data-vb-html-title') || '').trim();
  const fixedHeight = parseOptionalFixedHeight(codeEl.getAttribute('data-vb-html-height'));

  const currentTheme = normalizeThemeMode(initialTheme);
  let currentHeight = fixedHeight ?? clampHeight(DEFAULT_INITIAL_HEIGHT);
  let showingSource = false;
  let isFullscreen = false;
  let destroyed = false;

  let activeIframe: HTMLIFrameElement | null = null;
  let activeToken = '';
  let activeInitPort: MessagePort | null = null;
  let activeLivePort: MessagePort | null = null;
  let debounceTimer: number | null = null;
  let copyFeedbackTimer: number | null = null;
  let savedBodyOverflow: string | null = null;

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

  const sourceBtn = createActionButton('查看源码', 'source', false);
  const copyBtn = createActionButton('复制', 'copy');
  const resetBtn = createActionButton('重置', 'reset');
  const fullscreenBtn = createActionButton('全屏', 'fullscreen', false);

  actionsEl.appendChild(sourceBtn);
  actionsEl.appendChild(copyBtn);
  actionsEl.appendChild(resetBtn);
  actionsEl.appendChild(fullscreenBtn);

  toolbarEl.appendChild(metaEl);
  toolbarEl.appendChild(actionsEl);

  const stageEl = document.createElement('div');
  stageEl.className = 'vb-html-preview-stage';
  stageEl.style.height = `${currentHeight}px`;

  const loadingEl = document.createElement('div');
  loadingEl.className = 'vb-html-preview-loading';
  loadingEl.textContent = debounceMs > 0 ? '准备交互预览中...' : '加载交互预览中...';
  stageEl.appendChild(loadingEl);

  const sourceWrapEl = document.createElement('div');
  sourceWrapEl.className = 'vb-html-preview-source';
  sourceWrapEl.hidden = true;

  const sourcePreEl = document.createElement('pre');
  sourcePreEl.className = 'vb-html-preview-source-pre';
  const sourceCodeEl = document.createElement('code');
  sourceCodeEl.className = 'vb-html-preview-source-code';
  sourceCodeEl.textContent = source;
  sourcePreEl.appendChild(sourceCodeEl);
  sourceWrapEl.appendChild(sourcePreEl);

  cardEl.appendChild(toolbarEl);
  cardEl.appendChild(stageEl);
  cardEl.appendChild(sourceWrapEl);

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
    showingSource = nextVisible;
    stageEl.hidden = nextVisible;
    sourceWrapEl.hidden = !nextVisible;
    cardEl.dataset.vbHtmlMode = nextVisible ? 'source' : 'preview';
    const nextLabel = nextVisible ? '返回预览' : '查看源码';
    sourceBtn.textContent = nextLabel;
    sourceBtn.title = nextLabel;
    sourceBtn.setAttribute('aria-label', nextLabel);
    sourceBtn.setAttribute('aria-pressed', nextVisible ? 'true' : 'false');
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
      if (showingSource) {
        setSourceVisible(false);
      }
      stageEl.style.removeProperty('height');
      if (typeof document !== 'undefined' && document.body && savedBodyOverflow === null) {
        savedBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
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
      if (typeof document !== 'undefined' && document.body && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow;
        savedBodyOverflow = null;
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
            currentHeight = clampHeight(msg.height);
            stageEl.style.height = `${currentHeight}px`;
          }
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
      liveChannel.port1.postMessage({ type: 'vb-sandbox-theme', theme: currentTheme });
      loadingEl.hidden = true;
    }
  };

  sourceBtn.addEventListener('click', () => {
    setSourceVisible(!showingSource);
  });

  copyBtn.addEventListener('click', () => {
    copy(source);
    message.success('源码已复制');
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

  if (debounceMs > 0) {
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      mountSandbox();
    }, debounceMs);
  } else {
    mountSandbox();
  }

  return {
    cardEl,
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
      if (isFullscreen) {
        setFullscreen(false);
      }
      window.removeEventListener('message', onWindowMessage);
      document.removeEventListener('keydown', onEscapeKey);
      teardownSandbox();
    },
  };
}

interface AstHtmlPreviewEntry {
  title?: string;
  height?: number;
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
      const meta = parseHtmlPreviewMeta(node.meta);
      const source = typeof node.value === 'string' ? node.value : '';
      const key = `${VB_HTML_PREVIEW_SENTINEL_PREFIX}${nonce}:${seq}`;
      seq += 1;
      previewMap.set(key, {
        title: meta.title,
        height: meta.height,
        source,
      });
      node.lang = HTML_PREVIEW_LANGUAGE;
      node.value = `${key}\n${source}`;
    });
  };
}

function rehypeHtmlPreviewBlocks() {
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

      codeNode.properties = {
        ...(codeNode.properties || {}),
        className: [`language-${HTML_PREVIEW_LANGUAGE}`],
        'data-vb-html-preview': 'true',
        ...(entry.title ? { 'data-vb-html-title': entry.title } : {}),
        ...(entry.height ? { 'data-vb-html-height': String(entry.height) } : {}),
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

export function htmlPreviewPlugin(
  themeMode: AdminSandboxThemeMode,
  options?: { debounceMs?: number },
): BytemdPlugin {
  const normalizedTheme = normalizeThemeMode(themeMode);
  const debounceMs = options?.debounceMs ?? 350;

  return {
    remark: (processor) => processor.use(remarkHtmlPreviewMeta() as any),
    rehype: (processor) => processor.use(rehypeHtmlPreviewBlocks() as any),
    viewerEffect: ({ markdownBody }) => {
      const cleanups: Array<() => void> = [];
      const codeNodes = markdownBody.querySelectorAll<HTMLElement>(
        'pre > code[data-vb-html-preview="true"]',
      );

      codeNodes.forEach((codeEl) => {
        const preEl = codeEl.parentElement;
        if (!preEl || !preEl.parentNode || preEl.closest('.vb-html-preview-card')) {
          return;
        }
        const { cardEl, destroy } = createHtmlPreviewCard(codeEl, normalizedTheme, debounceMs);
        const sourceStart = preEl.getAttribute('data-vb-source-start');
        const sourceEnd = preEl.getAttribute('data-vb-source-end');
        if (sourceStart && sourceEnd) {
          cardEl.setAttribute('data-vb-source-start', sourceStart);
          cardEl.setAttribute('data-vb-source-end', sourceEnd);
        }
        cleanups.push(destroy);
        preEl.replaceWith(cardEl);
      });

      return () => {
        cleanups.forEach((cleanup) => cleanup());
      };
    },
  };
}
