'use client';

import '../../styles/html-preview.css';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { normalizeMermaidThemeMode } from '../Markdown/themeMode';
import { acquireBodyScrollLock } from '../../utils/bodyScrollLock';
import {
  HTML_SANDBOX_HOST_URL,
  SandboxDarkAdaptMode,
  SandboxThemeMode,
  clampSandboxHeight,
  normalizeSandboxTheme,
} from '../../utils/htmlSandbox';
import {
  observeHostSandboxThemeTokens,
  readHostSandboxThemeTokens,
} from '../../utils/sandboxThemeTokens';
import { ThemeContext } from '../../utils/themeContext';

const DEFAULT_ARTICLE_VIEWER_HEIGHT = 560;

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

export default function HtmlArticleViewer(props: {
  html: string;
  title?: string;
  initialHeight?: number;
}) {
  const { html, title, initialHeight = DEFAULT_ARTICLE_VIEWER_HEIGHT } = props;
  const { theme } = useContext(ThemeContext);
  const currentTheme: SandboxThemeMode = normalizeSandboxTheme(normalizeMermaidThemeMode(theme));
  const themeRef = useRef<SandboxThemeMode>(currentTheme);
  themeRef.current = currentTheme;

  const [height, setHeight] = useState<number>(() => clampSandboxHeight(initialHeight));
  const [loading, setLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mountVersion, setMountVersion] = useState(0);
  const [darkAdaptMode, setDarkAdaptMode] = useState<SandboxDarkAdaptMode>('auto');
  const [effectiveAdapt, setEffectiveAdapt] = useState<'off' | 'base' | 'invert'>('base');

  const darkAdaptRef = useRef<SandboxDarkAdaptMode>(darkAdaptMode);
  darkAdaptRef.current = darkAdaptMode;
  const effectiveAdaptRef = useRef<'off' | 'base' | 'invert'>(effectiveAdapt);
  effectiveAdaptRef.current = effectiveAdapt;
  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const htmlRef = useRef(html);
  htmlRef.current = html;
  const prevHtmlRef = useRef(html);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fullscreenBtnRef = useRef<HTMLButtonElement | null>(null);
  const livePortRef = useRef<MessagePort | null>(null);

  useEffect(() => {
    setHeight(clampSandboxHeight(initialHeight));
  }, [html, initialHeight]);

  useEffect(() => {
    if (html !== prevHtmlRef.current) {
      prevHtmlRef.current = html;
      setMountVersion((prev) => prev + 1);
    }
  }, [html]);

  useEffect(() => {
    if (!isFullscreen) {
      return;
    }
    const releaseScrollLock = acquireBodyScrollLock();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsFullscreen(false);
        fullscreenBtnRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      releaseScrollLock();
      window.requestAnimationFrame(() => {
        livePortRef.current?.postMessage({ type: 'vb-sandbox-measure' });
      });
    };
  }, [isFullscreen]);

  useEffect(() => {
    livePortRef.current?.postMessage({
      type: 'vb-sandbox-theme',
      theme: currentTheme,
      darkAdapt: darkAdaptMode,
      tokens: readHostSandboxThemeTokens(),
    });
  }, [currentTheme, darkAdaptMode]);

  useEffect(() => {
    return observeHostSandboxThemeTokens((tokens) => {
      livePortRef.current?.postMessage({
        type: 'vb-sandbox-theme',
        theme: themeRef.current,
        darkAdapt: darkAdaptRef.current,
        tokens,
      });
    });
  }, []);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) {
      return;
    }

    const token = createHandshakeToken();
    let initPort: MessagePort | null = null;
    let livePort: MessagePort | null = null;
    let disposed = false;

    const closePort = (port: MessagePort | null) => {
      if (!port) return;
      port.onmessage = null;
      try {
        port.close();
      } catch {
        // Ignore already-closed ports.
      }
    };

    const onWindowMessage = (event: MessageEvent) => {
      if (
        disposed ||
        event.source !== iframe.contentWindow ||
        event.origin !== window.location.origin
      ) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object') {
        return;
      }

      if (data.type === 'vb-sandbox-boot') {
        closePort(initPort);
        const initChannel = new MessageChannel();
        initPort = initChannel.port1;
        iframe.contentWindow?.postMessage({ type: 'vb-sandbox-init' }, window.location.origin, [
          initChannel.port2,
        ]);
        initChannel.port1.postMessage({
          type: 'vb-sandbox-render',
          html: htmlRef.current || '',
          theme: themeRef.current,
          darkAdapt: darkAdaptRef.current,
          tokens: readHostSandboxThemeTokens(),
          token,
        });
        return;
      }

      if (data.type === 'vb-sandbox-mounted' && data.token === token) {
        closePort(initPort);
        initPort = null;
        closePort(livePort);

        const liveChannel = new MessageChannel();
        livePort = liveChannel.port1;
        livePortRef.current = livePort;
        liveChannel.port1.onmessage = (portEvent: MessageEvent) => {
          const msg = portEvent.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'vb-sandbox-height' && typeof msg.height === 'number') {
            if (!isFullscreenRef.current) {
              setHeight(clampSandboxHeight(msg.height));
            }
            return;
          }
          if (
            msg.type === 'vb-sandbox-adapt-state' &&
            (msg.effectiveAdapt === 'off' ||
              msg.effectiveAdapt === 'base' ||
              msg.effectiveAdapt === 'invert')
          ) {
            effectiveAdaptRef.current = msg.effectiveAdapt;
            setEffectiveAdapt(msg.effectiveAdapt);
            return;
          }
          if (msg.type === 'vb-sandbox-escape' && isFullscreenRef.current) {
            setIsFullscreen(false);
            window.requestAnimationFrame(() => fullscreenBtnRef.current?.focus());
          }
        };
        iframe.contentWindow?.postMessage(
          { type: 'vb-sandbox-live-init', token },
          window.location.origin,
          [liveChannel.port2],
        );
        liveChannel.port1.postMessage({
          type: 'vb-sandbox-theme',
          theme: themeRef.current,
          darkAdapt: darkAdaptRef.current,
          tokens: readHostSandboxThemeTokens(),
        });
        setLoading(false);
      }
    };

    setLoading(true);
    window.addEventListener('message', onWindowMessage);
    // Attach the message listener before navigating so cached host/runner boots cannot be missed while passive effects lag.
    iframe.src = HTML_SANDBOX_HOST_URL;

    return () => {
      disposed = true;
      window.removeEventListener('message', onWindowMessage);
      closePort(initPort);
      closePort(livePort);
      if (livePortRef.current === livePort) {
        livePortRef.current = null;
      }
    };
  }, [mountVersion]);

  const handleReset = useCallback(() => {
    setLoading(true);
    setMountVersion((prev) => prev + 1);
  }, []);

  const handleToggleDarkAdapt = useCallback(() => {
    const nextMode: SandboxDarkAdaptMode =
      effectiveAdaptRef.current === 'invert' ? 'off' : 'invert';
    const nextEffective: 'off' | 'invert' = nextMode === 'invert' ? 'invert' : 'off';
    darkAdaptRef.current = nextMode;
    effectiveAdaptRef.current = nextEffective;
    setDarkAdaptMode(nextMode);
    setEffectiveAdapt(nextEffective);
  }, []);

  const isInverted = effectiveAdapt === 'invert';

  return (
    <div className="vb-html-article-viewer" data-html-article-viewer="true">
      <div
        className={`vb-html-preview-card${isFullscreen ? ' vb-html-preview-card--fullscreen' : ''}`}
        data-vb-html-mode="preview"
      >
        <div className="vb-html-preview-toolbar">
          <div className="vb-html-preview-meta">
            <span className="vb-html-preview-badge">HTML 作品</span>
            <span className="vb-html-preview-title">{title || '单页交互 HTML'}</span>
          </div>
          <div className="vb-html-preview-actions">
            <button
              type="button"
              className="vb-html-preview-btn"
              data-vb-action="dark-adapt"
              hidden={currentTheme !== 'dark'}
              aria-label={isInverted ? '已启用智能暗色，点击切回原色' : '点击启用智能暗色反转'}
              aria-pressed={isInverted}
              title={isInverted ? '已启用智能暗色，点击切回原色' : '点击启用智能暗色反转'}
              onClick={handleToggleDarkAdapt}
            >
              {isInverted ? '还原原色' : '智能暗色'}
            </button>
            <button
              type="button"
              className="vb-html-preview-btn"
              data-vb-action="reset"
              aria-label="重置预览"
              title="重置预览"
              onClick={handleReset}
            >
              重置
            </button>
            <button
              ref={fullscreenBtnRef}
              type="button"
              className="vb-html-preview-btn"
              data-vb-action="fullscreen"
              aria-label={isFullscreen ? '退出全屏' : '全屏预览'}
              aria-pressed={isFullscreen}
              title={isFullscreen ? '退出全屏' : '全屏预览'}
              onClick={() => {
                setIsFullscreen((prev) => !prev);
              }}
            >
              {isFullscreen ? '退出全屏' : '全屏'}
            </button>
          </div>
        </div>

        <div
          className="vb-html-preview-stage"
          style={isFullscreen ? undefined : { height: `${height}px` }}
        >
          <div className="vb-html-preview-loading" hidden={!loading}>
            加载交互作品中...
          </div>
          <iframe
            key={mountVersion}
            ref={iframeRef}
            className="vb-html-preview-iframe"
            referrerPolicy="no-referrer"
            title={title || '单页交互 HTML 作品'}
          />
        </div>
      </div>
    </div>
  );
}
