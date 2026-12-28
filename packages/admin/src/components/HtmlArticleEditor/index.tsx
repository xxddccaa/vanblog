import { useModel } from '@umijs/max';
import { HTML_SANDBOX_HOST_URL } from '@vanblog/markdown-plugins/html-sandbox';
import { Button, Dropdown, Modal, Segmented, Space, Spin, Typography, message } from 'antd';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HTML_STARTER_TEMPLATES, type HtmlStarterTemplate } from './starterTemplates';
import './index.less';

export interface HtmlArticleEditorProps {
  value: string;
  onChange: (value: string) => void;
  loading?: boolean;
}

type SandboxThemeMode = 'light' | 'dark';
type SandboxDarkAdaptMode = 'auto' | 'base' | 'invert' | 'off';
type SandboxEffectiveAdapt = 'off' | 'base' | 'invert';
type PreviewViewportMode = 'desktop' | 'mobile';
type SandboxErrorKind = 'error' | 'unhandledrejection';

interface SandboxErrorEntry {
  key: string;
  kind: SandboxErrorKind;
  message: string;
  line: number | null;
  column: number | null;
  count: number;
}

const MAX_SANDBOX_ERRORS = 100;
const MAX_SANDBOX_ERROR_MESSAGE_LEN = 512;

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
  const [sandboxErrors, setSandboxErrors] = useState<SandboxErrorEntry[]>([]);
  const [consoleExpanded, setConsoleExpanded] = useState(false);
  const [darkAdaptMode, setDarkAdaptMode] = useState<SandboxDarkAdaptMode>('auto');
  const [effectiveAdapt, setEffectiveAdapt] = useState<SandboxEffectiveAdapt>(
    currentTheme === 'dark' ? 'base' : 'off',
  );

  const darkAdaptRef = useRef<SandboxDarkAdaptMode>(darkAdaptMode);
  darkAdaptRef.current = darkAdaptMode;
  const effectiveAdaptRef = useRef<SandboxEffectiveAdapt>(effectiveAdapt);
  effectiveAdaptRef.current = effectiveAdapt;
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
    livePortRef.current?.postMessage({
      type: 'vb-sandbox-theme',
      theme: currentTheme,
      darkAdapt: darkAdaptMode,
    });
  }, [currentTheme, darkAdaptMode]);

  useEffect(() => {
    setSandboxErrors([]);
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
          darkAdapt: darkAdaptRef.current,
          token,
          reportErrors: true,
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
            return;
          }
          if (msg.type === 'vb-sandbox-error' && msg.version === 1) {
            if (typeof msg.message !== 'string') return;
            const cleanedMessage = msg.message
              .replace(/[\u0000-\u001f\u007f]+/g, ' ')
              .trim()
              .slice(0, MAX_SANDBOX_ERROR_MESSAGE_LEN);
            if (!cleanedMessage) return;
            const kind: SandboxErrorKind =
              msg.kind === 'unhandledrejection' ? 'unhandledrejection' : 'error';
            const line =
              typeof msg.line === 'number' && Number.isFinite(msg.line) && msg.line > 0
                ? Math.floor(msg.line)
                : null;
            const column =
              typeof msg.column === 'number' && Number.isFinite(msg.column) && msg.column > 0
                ? Math.floor(msg.column)
                : null;
            const reportedCount =
              typeof msg.count === 'number' && Number.isFinite(msg.count) && msg.count >= 1
                ? Math.floor(msg.count)
                : 1;
            const key = `${kind}\u0001${cleanedMessage}\u0001${line ?? ''}\u0001${column ?? ''}`;
            setSandboxErrors((prev) => {
              const existingIdx = prev.findIndex((item) => item.key === key);
              if (existingIdx !== -1) {
                const next = [...prev];
                next[existingIdx] = {
                  ...next[existingIdx],
                  count: Math.max(next[existingIdx].count + 1, reportedCount),
                };
                return next;
              }
              if (prev.length >= MAX_SANDBOX_ERRORS) {
                return prev;
              }
              return [
                ...prev,
                {
                  key,
                  kind,
                  message: cleanedMessage,
                  line,
                  column,
                  count: reportedCount,
                },
              ];
            });
            setConsoleExpanded(true);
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
        });
        setPreviewLoading(false);
      }
    };

    setPreviewLoading(true);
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

  const applyStarterTemplate = useCallback(
    (template: HtmlStarterTemplate) => {
      if (!String(latestValueRef.current || '').trim()) {
        onChange(template.html);
        message.success(`已插入「${template.label}」模板`);
        return;
      }
      Modal.confirm({
        title: `确认替换为「${template.label}」？`,
        content: '当前编辑器中已有内容，应用模板将覆盖现有源码。',
        okText: '确认覆盖',
        cancelText: '取消',
        onOk: () => {
          onChange(template.html);
          message.success(`已替换为「${template.label}」`);
        },
      });
    },
    [onChange],
  );

  const templateMenuItems = useMemo(
    () =>
      HTML_STARTER_TEMPLATES.map((template) => ({
        key: template.key,
        label: (
          <div data-testid={`html-template-option-${template.key}`}>
            <div style={{ fontWeight: 500 }}>{template.label}</div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>{template.description}</div>
          </div>
        ),
        onClick: () => applyStarterTemplate(template),
      })),
    [applyStarterTemplate],
  );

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

  const handleToggleDarkAdapt = useCallback(() => {
    const nextMode: SandboxDarkAdaptMode =
      effectiveAdaptRef.current === 'invert' ? 'off' : 'invert';
    const nextEffective: SandboxEffectiveAdapt = nextMode === 'invert' ? 'invert' : 'off';
    darkAdaptRef.current = nextMode;
    effectiveAdaptRef.current = nextEffective;
    setDarkAdaptMode(nextMode);
    setEffectiveAdapt(nextEffective);
  }, []);

  const isInverted = effectiveAdapt === 'invert';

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
                <Dropdown menu={{ items: templateMenuItems }} trigger={['click']}>
                  <Button size="small" data-testid="html-template-dropdown">
                    插入模板 ▾
                  </Button>
                </Dropdown>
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
            <div className="vb-html-editor-toolbar vb-html-editor-toolbar--preview">
              <div className="vb-html-editor-toolbar-title">
                <Typography.Text strong>隔离沙箱实时预览</Typography.Text>
              </div>
              <Space size={6} wrap className="vb-html-editor-toolbar-actions">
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
                {currentTheme === 'dark' ? (
                  <Button
                    size="small"
                    type={isInverted ? 'primary' : 'default'}
                    ghost={isInverted}
                    data-testid="html-editor-dark-adapt-btn"
                    aria-pressed={isInverted}
                    title={isInverted ? '已启用智能暗色，点击切回原色' : '点击启用智能暗色反转'}
                    onClick={handleToggleDarkAdapt}
                  >
                    {isInverted ? '还原原色' : '智能暗色'}
                  </Button>
                ) : null}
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
                />
              </div>
            </div>
            <div
              className={`vb-html-console-drawer${
                consoleExpanded ? ' vb-html-console-drawer--open' : ''
              }`}
              data-testid="html-console-drawer"
            >
              <div className="vb-html-console-header">
                <button
                  type="button"
                  className="vb-html-console-toggle"
                  data-testid="html-console-toggle"
                  aria-expanded={consoleExpanded}
                  onClick={() => setConsoleExpanded((prev) => !prev)}
                >
                  <span>沙箱错误控制台</span>
                  <span
                    className={`vb-html-console-badge${
                      sandboxErrors.length > 0 ? ' vb-html-console-badge--has-errors' : ''
                    }`}
                    data-testid="html-console-count"
                  >
                    {sandboxErrors.length}
                  </span>
                </button>
                {sandboxErrors.length > 0 ? (
                  <Button
                    size="small"
                    type="text"
                    data-testid="html-console-clear"
                    onClick={() => setSandboxErrors([])}
                  >
                    清空
                  </Button>
                ) : null}
              </div>
              {consoleExpanded ? (
                <div className="vb-html-console-body" data-testid="html-console-list">
                  {sandboxErrors.length === 0 ? (
                    <div className="vb-html-console-empty">当前沙箱运行无报错</div>
                  ) : (
                    sandboxErrors.map((entry) => (
                      <div key={entry.key} className="vb-html-console-item">
                        <span className="vb-html-console-kind">
                          {entry.kind === 'unhandledrejection' ? 'Promise 异常' : 'JS 报错'}
                        </span>
                        <span className="vb-html-console-msg">{entry.message}</span>
                        {entry.line !== null ? (
                          <span className="vb-html-console-loc">
                            L{entry.line}
                            {entry.column !== null ? `:${entry.column}` : ''}
                          </span>
                        ) : null}
                        {entry.count > 1 ? (
                          <span className="vb-html-console-dup">×{entry.count}</span>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Spin>
  );
}
