import { useModel } from '@umijs/max';
import { Button, Modal, Segmented, Space, Spin, Typography, message } from 'antd';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.less';

export interface HtmlArticleEditorProps {
  value: string;
  onChange: (value: string) => void;
  loading?: boolean;
}

type SandboxThemeMode = 'light' | 'dark';
type PreviewViewportMode = 'desktop' | 'mobile';

const HTML_SANDBOX_HOST_PATH = '/sandbox/html-host';

const STARTER_HTML_TEMPLATE = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>交互作品演示</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f8fafc;
      --card: #ffffff;
      --text: #0f172a;
      --accent: #2563eb;
    }
    html[data-theme="dark"] {
      --bg: #0f172a;
      --card: #1e293b;
      --text: #f8fafc;
      --accent: #60a5fa;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      font-family: system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .panel {
      max-width: 680px;
      margin: 0 auto;
      padding: 24px;
      border-radius: 14px;
      background: var(--card);
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
    }
    button {
      padding: 8px 16px;
      border: 0;
      border-radius: 8px;
      background: var(--accent);
      color: #fff;
      font-size: 14px;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="panel">
    <h1>单页交互 HTML 作品</h1>
    <p>此页面在完全隔离的无网络沙箱中运行，可通过 <code>html[data-theme="dark"]</code> 自动适配暗色模式。</p>
    <button id="demo-btn" type="button">点击测试交互 (0)</button>
  </div>
  <script>
    let count = 0;
    const btn = document.getElementById('demo-btn');
    btn.addEventListener('click', () => {
      count += 1;
      btn.textContent = '点击测试交互 (' + count + ')';
    });
  </script>
</body>
</html>
`;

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

export default function HtmlArticleEditor(props: HtmlArticleEditorProps) {
  const { value, onChange, loading = false } = props;
  const { initialState } = useModel('@@initialState') || {};
  const navTheme = String(initialState?.settings?.navTheme || 'light');
  const currentTheme: SandboxThemeMode = navTheme.toLowerCase().includes('dark') ? 'dark' : 'light';
  const themeRef = useRef<SandboxThemeMode>(currentTheme);
  themeRef.current = currentTheme;

  const [viewportMode, setViewportMode] = useState<PreviewViewportMode>('desktop');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [mountVersion, setMountVersion] = useState(0);

  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const debouncedHtmlRef = useRef(value || '');
  const latestValueRef = useRef(value || '');
  latestValueRef.current = value || '';
  const debounceTimerRef = useRef<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const livePortRef = useRef<MessagePort | null>(null);
  const fullscreenBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const next = value || '';
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (next === debouncedHtmlRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      debounceTimerRef.current = null;
      debouncedHtmlRef.current = next;
      setMountVersion((prev) => prev + 1);
    }, 350);
    debounceTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (debounceTimerRef.current === timer) {
        debounceTimerRef.current = null;
      }
    };
  }, [value]);

  useEffect(() => {
    if (!isFullscreen) {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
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
      document.body.style.overflow = prevOverflow;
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
          html: debouncedHtmlRef.current || '',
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
        setPreviewLoading(false);
      }
    };

    setPreviewLoading(true);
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

  const stats = useMemo(() => {
    const text = value || '';
    const lineCount = text ? text.split('\n').length : 1;
    return { lines: lineCount, chars: text.length };
  }, [value]);

  const handleTextareaKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const current = latestValueRef.current || '';

      if (start === end && !event.shiftKey) {
        const next = `${current.slice(0, start)}  ${current.slice(end)}`;
        onChange(next);
        window.requestAnimationFrame(() => {
          target.selectionStart = start + 2;
          target.selectionEnd = start + 2;
        });
        return;
      }

      const lineStart = start === 0 ? 0 : current.lastIndexOf('\n', start - 1) + 1;
      const endAnchor = start !== end && end > 0 && current[end - 1] === '\n' ? end - 1 : end;
      const nextNewline = current.indexOf('\n', endAnchor);
      const blockEnd = Math.max(lineStart, nextNewline === -1 ? current.length : nextNewline);
      const selectedBlock = current.slice(lineStart, blockEnd);
      const lines = selectedBlock.split('\n');

      let firstDelta = 0;
      let totalDelta = 0;
      const nextLines = lines.map((line, index) => {
        if (event.shiftKey) {
          let removed = 0;
          if (line.startsWith('  ')) {
            removed = 2;
          } else if (line.startsWith('\t') || line.startsWith(' ')) {
            removed = 1;
          }
          if (index === 0) firstDelta = -removed;
          totalDelta -= removed;
          return line.slice(removed);
        }
        if (index === 0) firstDelta = 2;
        totalDelta += 2;
        return `  ${line}`;
      });

      const next = `${current.slice(0, lineStart)}${nextLines.join('\n')}${current.slice(blockEnd)}`;
      const nextStart = Math.max(lineStart, start + firstDelta);
      const nextEnd = Math.max(nextStart, end + totalDelta);
      onChange(next);
      window.requestAnimationFrame(() => {
        target.selectionStart = nextStart;
        target.selectionEnd = nextEnd;
      });
    },
    [onChange],
  );

  const handleInsertTemplate = useCallback(() => {
    if (!String(value || '').trim()) {
      onChange(STARTER_HTML_TEMPLATE);
      message.success('已插入单页 HTML 模板');
      return;
    }
    Modal.confirm({
      title: '确认替换为单页 HTML 模板？',
      content: '当前编辑器中已有内容，插入模板将覆盖现有源码。',
      okText: '确认覆盖',
      cancelText: '取消',
      onOk: () => {
        onChange(STARTER_HTML_TEMPLATE);
        message.success('已替换为单页 HTML 模板');
      },
    });
  }, [onChange, value]);

  const handleFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        if (!String(latestValueRef.current || '').trim()) {
          onChange(text);
          message.success(`已导入 ${file.name}`);
          return;
        }
        Modal.confirm({
          title: `确认导入 ${file.name}？`,
          content: '当前编辑器中已有内容，导入文件将覆盖现有源码。',
          okText: '确认覆盖',
          cancelText: '取消',
          onOk: () => {
            onChange(text);
            message.success(`已导入 ${file.name}`);
          },
        });
      } catch {
        message.error('读取 HTML 文件失败');
      }
    },
    [onChange],
  );

  const handleResetPreview = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    debouncedHtmlRef.current = value || '';
    setPreviewLoading(true);
    setMountVersion((prev) => prev + 1);
  }, [value]);

  return (
    <Spin spinning={loading}>
      <div className={`vb-html-article-editor ${currentTheme}`} data-testid="html-article-editor">
        <div className="vb-html-editor-split">
          <div className="vb-html-editor-pane vb-html-editor-pane--source">
            <div className="vb-html-editor-toolbar">
              <Space size={8}>
                <Typography.Text strong>单页 HTML 源码</Typography.Text>
                <span className="vb-html-editor-stats">
                  {stats.lines} 行 · {stats.chars} 字符
                </span>
              </Space>
              <Space size={6}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm,text/html"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
                <Button size="small" onClick={() => fileInputRef.current?.click()}>
                  导入 .html
                </Button>
                <Button size="small" onClick={handleInsertTemplate}>
                  插入模板
                </Button>
              </Space>
            </div>
            <textarea
              className="vb-html-editor-textarea"
              data-testid="html-article-textarea"
              spellCheck={false}
              placeholder="在此编写或粘贴单页 HTML（可内联 <style> 与 <script>，沙箱默认禁止外联脚本和网络请求）..."
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={handleTextareaKeyDown}
            />
          </div>

          <div
            className={`vb-html-editor-pane vb-html-editor-pane--preview${
              isFullscreen ? ' vb-html-editor-pane--fullscreen' : ''
            }`}
          >
            <div className="vb-html-editor-toolbar">
              <Space size={8}>
                <Typography.Text strong>隔离沙箱实时预览</Typography.Text>
              </Space>
              <Space size={6}>
                <Segmented
                  size="small"
                  data-testid="html-editor-viewport-switch"
                  value={viewportMode}
                  onChange={(next) => setViewportMode(next as PreviewViewportMode)}
                  options={[
                    { label: '桌面', value: 'desktop' },
                    { label: '移动端', value: 'mobile' },
                  ]}
                />
                <Button
                  size="small"
                  data-testid="html-editor-reset-btn"
                  onClick={handleResetPreview}
                >
                  重置
                </Button>
                <Button
                  ref={fullscreenBtnRef}
                  size="small"
                  data-testid="html-editor-fullscreen-btn"
                  onClick={() => setIsFullscreen((prev) => !prev)}
                >
                  {isFullscreen ? '退出全屏' : '全屏'}
                </Button>
              </Space>
            </div>
            <div
              className={`vb-html-editor-stage${
                viewportMode === 'mobile' ? ' vb-html-editor-stage--mobile' : ''
              }`}
              data-viewport={viewportMode}
            >
              {previewLoading ? (
                <div className="vb-html-editor-loading">加载隔离沙箱预览中...</div>
              ) : null}
              <div className="vb-html-editor-frame-shell">
                <iframe
                  key={mountVersion}
                  ref={iframeRef}
                  className="vb-html-editor-iframe"
                  referrerPolicy="no-referrer"
                  title="单页 HTML 作品实时预览"
                  src={HTML_SANDBOX_HOST_PATH}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Spin>
  );
}
