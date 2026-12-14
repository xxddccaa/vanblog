'use client';

import '../../styles/html-preview.css';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import copy from 'copy-to-clipboard';
import toast from 'react-hot-toast';
import { normalizeMermaidThemeMode } from '../Markdown/mermaidTheme';
import { acquireBodyScrollLock } from '../../utils/bodyScrollLock';
import {
  HTML_SANDBOX_HOST_PATH,
  SandboxThemeMode,
  clampSandboxHeight,
  normalizeSandboxTheme,
} from '../../utils/htmlSandbox';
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
  const [showingSource, setShowingSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mountVersion, setMountVersion] = useState(0);

  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const htmlRef = useRef(html);
  htmlRef.current = html;
  const prevHtmlRef = useRef(html);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fullscreenBtnRef = useRef<HTMLButtonElement | null>(null);
  const livePortRef = useRef<MessagePort | null>(null);
  const copyTimerRef = useRef<number | null>(null);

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
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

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
    livePortRef.current?.postMessage({ type: 'vb-sandbox-theme', theme: currentTheme });
  }, [currentTheme]);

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
        liveChannel.port1.postMessage({ type: 'vb-sandbox-theme', theme: themeRef.current });
        setLoading(false);
      }
    };

    setLoading(true);
    window.addEventListener('message', onWindowMessage);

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

  const handleCopy = useCallback(() => {
    copy(html || '');
    toast.success('源码已复制', { className: 'toast' });
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1500);
  }, [html]);

  const handleReset = useCallback(() => {
    setShowingSource(false);
    setLoading(true);
    setMountVersion((prev) => prev + 1);
  }, []);

  return (
    <div className="vb-html-article-viewer" data-html-article-viewer="true">
      <div
        className={`vb-html-preview-card${isFullscreen ? ' vb-html-preview-card--fullscreen' : ''}`}
        data-vb-html-mode={showingSource ? 'source' : 'preview'}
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
              data-vb-action="source"
              aria-label={showingSource ? '返回预览' : '查看源码'}
              aria-pressed={showingSource}
              title={showingSource ? '返回预览' : '查看源码'}
              onClick={() => setShowingSource((prev) => !prev)}
            >
              {showingSource ? '返回预览' : '查看源码'}
            </button>
            <button
              type="button"
              className="vb-html-preview-btn"
              data-vb-action="copy"
              aria-label="复制源码"
              title="复制源码"
              onClick={handleCopy}
            >
              {copied ? '已复制' : '复制'}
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
                setShowingSource(false);
                setIsFullscreen((prev) => !prev);
              }}
            >
              {isFullscreen ? '退出全屏' : '全屏'}
            </button>
          </div>
        </div>

        <div
          className="vb-html-preview-stage"
          hidden={showingSource}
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
            src={HTML_SANDBOX_HOST_PATH}
          />
        </div>

        <div className="vb-html-preview-source" hidden={!showingSource}>
          <pre className="vb-html-preview-source-pre">
            <code className="vb-html-preview-source-code">{html || ''}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
