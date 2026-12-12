import React from 'react';
import { Alert, Segmented, Tag, Typography } from 'antd';
import {
  getPaletteById,
  getScopedPreviewStyleVars,
  type CompiledStyleBundle,
  type StyleMode,
} from '@vanblog/style-engine';

const { Text } = Typography;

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
            border: '1px solid rgba(128, 128, 128, 0.45)',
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
  const scopedVars = getScopedPreviewStyleVars(config, previewMode);
  const activeAudit = compiled.contrastAudit[previewMode];
  const failingChecks = activeAudit.checks.filter((check) => !check.pass);
  const activePalette =
    getPaletteById(
      previewMode === 'dark' ? config.darkPaletteId : config.lightPaletteId,
      previewMode,
    ) || compiled.lightPalette;

  const navStyle = config.layout.navbar;
  const homeLayout = config.layout.home;

  const navBg =
    navStyle === 'minimal'
      ? `rgb(var(--vb-color-bg-rgb) / 0.92)`
      : navStyle === 'sticky-blur'
        ? `rgb(var(--vb-color-header-bg-rgb) / 0.85)`
        : 'var(--vb-color-header-bg)';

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
          <div style={{ fontSize: 12, opacity: 0.72 }}>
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

      <div
        data-testid="style-workbench-preview"
        data-preview-mode={previewMode}
        style={{
          ...(scopedVars as React.CSSProperties),
          backgroundColor: 'var(--vb-color-bg)',
          color: 'var(--vb-color-ink)',
          fontFamily: 'var(--vb-font-body)',
          border: '1px solid var(--vb-color-border)',
          borderRadius: 'var(--vb-radius-md)',
          overflow: 'hidden',
          boxShadow: 'var(--vb-shadow-md)',
        }}
      >
        {/* Simulated site navbar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            background: navBg,
            backdropFilter: navStyle === 'sticky-blur' ? 'blur(var(--vb-surface-blur))' : 'none',
            borderBottom:
              navStyle === 'minimal'
                ? '1px solid transparent'
                : '1px solid var(--vb-color-header-border)',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--vb-font-heading)',
              fontWeight: 600,
              fontSize: 14,
              color: 'var(--vb-color-ink)',
            }}
          >
            {props.siteName || 'VanBlog'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
            <span style={{ color: 'var(--vb-color-accent)', fontWeight: 600 }}>首页</span>
            <span style={{ color: 'var(--vb-color-ink-secondary)' }}>归档</span>
            {config.visitorSwitch === 'presets' ? (
              <span
                style={{
                  padding: '2px 6px',
                  borderRadius: 'var(--vb-radius-sm)',
                  backgroundColor: 'var(--vb-color-accent-soft)',
                  color: 'var(--vb-color-accent)',
                  fontWeight: 500,
                }}
              >
                风格切换
              </span>
            ) : null}
            {config.visitorSwitch === 'locked' ? (
              <span style={{ color: 'var(--vb-color-ink-muted)' }}>锁定模式</span>
            ) : null}
          </div>
        </div>

        {/* Simulated home layout */}
        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {homeLayout === 'classic-sidebar' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 78px', gap: 8 }}>
              <div
                style={{
                  backgroundColor: 'var(--vb-color-surface)',
                  border: '1px solid var(--vb-color-border)',
                  borderRadius: 'var(--vb-radius-md)',
                  padding: 10,
                  boxShadow: 'var(--vb-shadow-card)',
                }}
              >
                <div
                  style={{
                    fontFamily: 'var(--vb-font-heading)',
                    fontSize: 13,
                    fontWeight: 600,
                    marginBottom: 4,
                  }}
                >
                  经典双栏 · 文章卡片示例
                </div>
                <div style={{ fontSize: 11, color: 'var(--vb-color-ink-muted)' }}>
                  2026-10-01 · 工程实践
                </div>
              </div>
              <div
                style={{
                  backgroundColor: 'var(--vb-color-surface)',
                  border: '1px solid var(--vb-color-border)',
                  borderRadius: 'var(--vb-radius-md)',
                  padding: 8,
                  textAlign: 'center',
                  boxShadow: 'var(--vb-shadow-card)',
                }}
              >
                <div
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '9999px',
                    backgroundColor: 'var(--vb-color-accent)',
                    margin: '0 auto 4px',
                  }}
                />
                <div style={{ fontSize: 10, color: 'var(--vb-color-ink-secondary)' }}>侧边栏</div>
              </div>
            </div>
          ) : null}

          {homeLayout === 'minimal-list' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {['极简单栏 · 长文排版示例', '次条文章紧凑视图'].map((title) => (
                <div
                  key={title}
                  style={{
                    backgroundColor: 'var(--vb-color-surface)',
                    border: '1px solid var(--vb-color-border)',
                    borderRadius: 'var(--vb-radius-md)',
                    padding: '8px 10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontFamily: 'var(--vb-font-heading)', fontSize: 12, fontWeight: 600 }}>
                    {title}
                  </span>
                  <span style={{ fontSize: 10, color: 'var(--vb-color-accent)' }}>阅读 →</span>
                </div>
              ))}
            </div>
          ) : null}

          {homeLayout === 'magazine-grid' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <div
                style={{
                  gridColumn: 'span 2',
                  backgroundColor: 'var(--vb-color-surface)',
                  border: '1px solid var(--vb-color-border-strong)',
                  borderRadius: 'var(--vb-radius-md)',
                  padding: 9,
                  boxShadow: 'var(--vb-shadow-card)',
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    padding: '1px 6px',
                    borderRadius: 'var(--vb-radius-pill)',
                    backgroundColor: 'var(--vb-color-accent-soft)',
                    color: 'var(--vb-color-accent)',
                    fontSize: 10,
                    fontWeight: 600,
                    marginBottom: 4,
                  }}
                >
                  置顶聚焦
                </span>
                <div style={{ fontFamily: 'var(--vb-font-heading)', fontSize: 13, fontWeight: 600 }}>
                  杂志网格 · 焦点首篇
                </div>
              </div>
              {['网格文章 A', '网格文章 B'].map((item) => (
                <div
                  key={item}
                  style={{
                    backgroundColor: 'var(--vb-color-surface)',
                    border: '1px solid var(--vb-color-border)',
                    borderRadius: 'var(--vb-radius-md)',
                    padding: 8,
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                >
                  {item}
                </div>
              ))}
            </div>
          ) : null}

          {/* Simulated Markdown prose preview */}
          <div
            style={{
              backgroundColor: 'var(--vb-color-surface)',
              border: '1px solid var(--vb-color-border)',
              borderRadius: 'var(--vb-radius-md)',
              padding: 12,
              boxShadow: 'var(--vb-shadow-card)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span
                style={{
                  fontFamily: 'var(--vb-font-heading)',
                  fontSize: 14,
                  fontWeight: 600,
                  color: 'var(--vb-color-ink)',
                }}
              >
                正文与组件质感预览
              </span>
              <span
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 'var(--vb-radius-pill)',
                  backgroundColor: 'var(--vb-color-accent-soft)',
                  color: 'var(--vb-color-accent)',
                  fontWeight: 600,
                }}
              >
                {config.layout.post === 'focus' ? '沉浸单栏' : '右侧目录'}
              </span>
            </div>

            <p style={{ margin: 0, fontSize: 12, lineHeight: 'var(--vb-prose-line-height)', color: 'var(--vb-color-ink-secondary)' }}>
              正文示例包含{' '}
              <span style={{ color: 'var(--vb-color-accent)', textDecoration: 'underline' }}>
                超链接强调
              </span>{' '}
              与{' '}
              <code
                style={{
                  backgroundColor: 'var(--vb-color-inline-code-bg)',
                  color: 'var(--vb-color-inline-code-ink)',
                  border: '1px solid var(--vb-color-border)',
                  borderRadius: 'var(--vb-radius-sm)',
                  padding: '1px 4px',
                  fontFamily: 'var(--vb-font-mono)',
                  fontSize: 11,
                }}
              >
                inline_token
              </code>
              。
            </p>

            <div
              style={{
                backgroundColor: 'var(--vb-color-quote-bg)',
                borderLeft: '3px solid var(--vb-color-quote-border)',
                color: 'var(--vb-color-quote-ink)',
                borderRadius: 'var(--vb-radius-sm)',
                padding: '6px 8px',
                fontSize: 11,
              }}
            >
              引用块会在亮暗双模式下自动维持可读对比度。
            </div>

            <pre
              style={{
                margin: 0,
                backgroundColor: 'var(--vb-color-code-bg)',
                color: 'var(--vb-color-code-ink)',
                border: '1px solid var(--vb-color-code-border)',
                borderRadius: 'var(--vb-radius-md)',
                padding: '8px 10px',
                fontFamily: 'var(--vb-font-mono)',
                fontSize: 11,
                overflowX: 'auto',
              }}
            >
              {`const style = "${config.presetId}";\nexport default compile(style);`}
            </pre>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <span
                style={{
                  display: 'inline-block',
                  padding: '3px 10px',
                  borderRadius: 'var(--vb-radius-sm)',
                  backgroundColor: 'var(--vb-color-accent)',
                  color: 'var(--vb-color-accent-ink)',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                阅读全文
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
