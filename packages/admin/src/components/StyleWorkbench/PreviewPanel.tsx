import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Segmented, Tag, Typography } from 'antd';
import type { CompiledStyleBundle, StyleMode } from '@vanblog/style-engine';

const { Text } = Typography;

const PREVIEW_UPDATE_MESSAGE = 'vanblog:style-preview:update';
const PREVIEW_READY_MESSAGE = 'vanblog:style-preview:ready';
const PREVIEW_STAGE_HEIGHT = 680;

type PreviewView = 'home' | 'post';
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

const PREVIEW_VIEWPORT_WIDTHS: Record<PreviewViewport, number> = {
  desktop: 1440,
  tablet: 768,
  mobile: 390,
};

export function SwatchStrip(props: { swatches: readonly string[]; size?: number }) {
  const size = props.size ?? 12;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {props.swatches.slice(0, 4).map((color, idx) => (
        <span
          key={`${color}-${idx}`}
          style={{
            display: 'inline-block',
            width: size,
            height: size,
            borderRadius: '9999px',
            backgroundColor: color,
            border: '1px solid var(--admin-border-strong)',
          }}
        />
      ))}
    </span>
  );
}

export default function PreviewPanel(props: {
  compiled: CompiledStyleBundle;
  previewMode: StyleMode;
  onPreviewModeChange: (mode: StyleMode) => void;
  siteName?: string;
}) {
  const { compiled, previewMode } = props;
  const { config } = compiled;
  const activeAudit = compiled.contrastAudit[previewMode];
  const failingChecks = activeAudit.checks.filter((check) => !check.pass);
  const activePalette = previewMode === 'dark' ? compiled.darkPalette : compiled.lightPalette;
  const previewBackground = previewMode === 'dark' ? compiled.darkTokens.bg : compiled.lightTokens.bg;

  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const [previewView, setPreviewView] = useState<PreviewView>('home');
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>('desktop');
  const [frameReady, setFrameReady] = useState(false);
  const [stageWidth, setStageWidth] = useState(0);
  const viewportWidth = PREVIEW_VIEWPORT_WIDTHS[previewViewport];
  const frameScale = stageWidth > 0 ? Math.min(1, stageWidth / viewportWidth) : 1;

  const postDraft = useCallback(() => {
    const frameWindow = frameRef.current?.contentWindow;
    if (!frameWindow) {
      return;
    }
    frameWindow.postMessage(
      {
        type: PREVIEW_UPDATE_MESSAGE,
        config,
        mode: previewMode,
        view: previewView,
        siteName: props.siteName,
      },
      window.location.origin,
    );
  }, [config, previewMode, previewView, props.siteName]);

  const latestDraft = useRef(postDraft);
  useLayoutEffect(() => {
    if (frameReady && latestDraft.current !== postDraft) {
      postDraft();
    }
    latestDraft.current = postDraft;
  }, [frameReady, postDraft]);

  useLayoutEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || event.origin !== window.location.origin || event.source !== frameWindow) {
        return;
      }
      const { data } = event;
      if (!data || typeof data !== 'object' || data.type !== PREVIEW_READY_MESSAGE) {
        return;
      }
      latestDraft.current();
      setFrameReady(true);
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useLayoutEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) {
      return;
    }
    const updateWidth = () => setStageWidth(stage.clientWidth);
    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(updateWidth);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  return (
    <div style={{ position: 'sticky', top: 16, paddingTop: 6 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Text strong>实时效果预览</Text>
          <div style={{ fontSize: 12, color: 'var(--admin-ink-secondary)' }}>
            当前配色：{activePalette.label}
          </div>
        </div>
        <Segmented
          size="small"
          value={previewMode}
          onChange={(next) => props.onPreviewModeChange(next as StyleMode)}
          options={[
            { label: '预览亮色', value: 'light' },
            { label: '预览暗色', value: 'dark' },
          ]}
        />
      </div>

      <div style={{ marginBottom: 12 }}>
        {activeAudit.pass ? (
          <Tag color="success" data-testid="contrast-audit-pass">
            WCAG AA 通过 · 最低对比度 {activeAudit.minRatioObserved.toFixed(2)}:1
          </Tag>
        ) : (
          <Alert
            type="warning"
            showIcon
            data-testid="contrast-audit-warning"
            message={`对比度偏低（${failingChecks.length} 项未达 4.5:1 可读标准）`}
            description={
              <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 12 }}>
                {failingChecks.map((item) => (
                  <li key={item.id}>
                    {item.label}: {item.ratio.toFixed(2)}:1 (&lt; {item.minRatio}:1)
                  </li>
                ))}
              </ul>
            }
          />
        )}
      </div>

      <div style={{ marginBottom: 14 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 8,
            flexWrap: 'wrap',
          }}
        >
          <Text strong>真实前台预览</Text>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Segmented
              size="small"
              value={previewViewport}
              onChange={(next) => setPreviewViewport(next as PreviewViewport)}
              options={[
                { label: '桌面', value: 'desktop' },
                { label: '平板', value: 'tablet' },
                { label: '手机', value: 'mobile' },
              ]}
            />
            <Segmented
              size="small"
              value={previewView}
              onChange={(next) => setPreviewView(next as PreviewView)}
              options={[
                { label: '首页', value: 'home' },
                { label: '文章页', value: 'post' },
              ]}
            />
          </div>
        </div>
        <div
          style={{
            border: '1px solid var(--admin-border)',
            borderRadius: 'var(--admin-radius-md)',
            overflow: 'hidden',
            backgroundColor: 'var(--admin-surface-bg-subtle)',
          }}
        >
          <div
            ref={previewStageRef}
            data-testid="style-workbench-viewport"
            data-viewport={previewViewport}
            style={{
              width: '100%',
              height: PREVIEW_STAGE_HEIGHT,
              backgroundColor: previewBackground,
              overflow: 'hidden',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <iframe
              ref={frameRef}
              title="VanBlog 前台风格预览"
              src="/preview/theme"
              data-testid="style-workbench-live-preview"
              onLoad={postDraft}
              style={{
                flex: 'none',
                width: viewportWidth,
                maxWidth: 'none',
                height: Math.ceil(PREVIEW_STAGE_HEIGHT / frameScale),
                border: 0,
                backgroundColor: previewBackground,
                colorScheme: previewMode,
                transform: `scale(${frameScale})`,
                transformOrigin: 'top center',
              }}
            />
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--admin-ink-secondary)', marginTop: 6 }}>
          {frameReady
            ? `已连接前台预览；${viewportWidth}px ${previewViewport === 'mobile' ? '手机' : previewViewport === 'tablet' ? '平板' : '桌面'}视口，未保存的改动会实时同步。`
            : '正在加载前台预览；若长时间空白，请确认前台服务已启动。'}
        </div>
      </div>
    </div>
  );
}
