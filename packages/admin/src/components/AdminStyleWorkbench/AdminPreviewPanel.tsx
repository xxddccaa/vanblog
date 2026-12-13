import React from 'react';
import { Alert, Segmented, Tag, Typography } from 'antd';
import {
  ADMIN_EDITOR_PREVIEW_OPTIONS,
  compileStyleConfig,
  getAdminCodeThemeById,
  getAdaptiveSyntaxTokens,
  type CompiledAdminStyleBundle,
  type StyleConfigV1,
  type StyleMode,
} from '@vanblog/style-engine';

const { Text } = Typography;

export function AdminSwatchStrip(props: { swatches: readonly string[]; size?: number }) {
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
            border: '1px solid rgba(128, 128, 128, 0.4)',
          }}
        />
      ))}
    </span>
  );
}

export default function AdminPreviewPanel(props: {
  compiled: CompiledAdminStyleBundle;
  previewMode: StyleMode;
  onPreviewModeChange: (mode: StyleMode) => void;
  siteStyleConfig?: StyleConfigV1 | null;
}) {
  const { compiled, previewMode } = props;
  const { config } = compiled;
  const tokens = previewMode === 'dark' ? compiled.darkTokens : compiled.lightTokens;
  const antd = previewMode === 'dark' ? compiled.antdTokens.dark : compiled.antdTokens.light;
  const editorTheme = previewMode === 'dark' ? compiled.editorTheme.dark : compiled.editorTheme.light;
  const activeAudit = compiled.contrastAudit[previewMode];
  const failingChecks = activeAudit.checks.filter((check) => !check.pass);
  const activePalette = previewMode === 'dark' ? compiled.darkPalette : compiled.lightPalette;
  const codeDef = getAdminCodeThemeById(config.editor.codeTheme);
  const editorPreviewMeta = ADMIN_EDITOR_PREVIEW_OPTIONS.find(
    (item) => item.id === config.editor.previewMode,
  );

  // Resolve right-hand editor preview palette according to chosen editor preview mode.
  const siteBundle = React.useMemo(
    () =>
      config.editor.previewMode === 'match-site'
        ? compileStyleConfig(props.siteStyleConfig)
        : null,
    [config.editor.previewMode, props.siteStyleConfig],
  );

  const siteModeTokens = siteBundle
    ? previewMode === 'dark'
      ? siteBundle.darkTokens
      : siteBundle.lightTokens
    : null;

  const previewSurface = siteModeTokens
    ? siteModeTokens.surface
    : config.editor.previewMode === 'writing-paper'
      ? editorTheme.writingSurface
      : editorTheme.surface;
  const previewInk = siteModeTokens ? siteModeTokens.ink : editorTheme.ink;
  const previewMuted = siteModeTokens ? siteModeTokens.inkSecondary : editorTheme.inkSecondary;
  const previewBorder = siteModeTokens ? siteModeTokens.border : editorTheme.border;
  const previewAccent = siteModeTokens ? siteModeTokens.accent : editorTheme.accent;
  const previewQuoteBg = siteModeTokens ? siteModeTokens.quoteBg : editorTheme.quoteBg;
  const previewQuoteBorder = siteModeTokens ? siteModeTokens.quoteBorder : editorTheme.quoteBorder;
  const previewCodeTokens = siteModeTokens
    ? getAdaptiveSyntaxTokens(
        siteModeTokens.codeBg,
        siteModeTokens.codeInk,
        siteModeTokens.codeBorder,
      )
    : editorTheme.code;

  const radiusMd = antd.borderRadius;
  const radiusSm = antd.borderRadiusSM;
  const isFloatingShell = config.chrome.shellLayout === 'floating';
  const isBrutalElevation = config.chrome.elevation === 'brutal';
  const cardBorderWidth = isBrutalElevation ? 2 : 1;
  const cardShadow = isBrutalElevation
    ? `3px 3px 0 ${tokens.borderStrong}`
    : config.chrome.elevation === 'elevated'
      ? previewMode === 'dark'
        ? '0 4px 14px rgba(0, 0, 0, 0.32)'
        : '0 4px 12px rgba(15, 23, 42, 0.06)'
      : 'none';

  return (
    <div style={{ position: 'sticky', top: 16, paddingTop: 4 }}>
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
          <Text strong>后台实景微缩预览</Text>
          <div style={{ fontSize: 12, opacity: 0.72 }}>
            配色：{activePalette.label} · 预览：{editorPreviewMeta?.label || config.editor.previewMode}
          </div>
        </div>
        <Segmented
          size="small"
          data-testid="admin-style-preview-mode-toggle"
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
          <Tag color="success" data-testid="admin-contrast-audit-pass">
            WCAG AA 通过 · 最低对比度 {activeAudit.minRatioObserved.toFixed(2)}:1
          </Tag>
        ) : (
          <Alert
            type="warning"
            showIcon
            data-testid="admin-contrast-audit-warning"
            message={`工作台对比度偏低（${failingChecks.length} 项未达可访问标准）`}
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
        data-testid="admin-style-workbench-preview"
        data-preview-mode={previewMode}
        data-admin-shell-layout={config.chrome.shellLayout}
        data-admin-elevation={config.chrome.elevation}
        style={{
          display: 'grid',
          gridTemplateColumns: '98px minmax(0, 1fr)',
          backgroundColor: tokens.canvas,
          color: tokens.ink,
          fontFamily: antd.fontFamily,
          border: `1px solid ${tokens.borderStrong}`,
          borderRadius: antd.borderRadiusLG,
          overflow: 'hidden',
          boxShadow: antd.boxShadowSecondary,
        }}
      >
        {/* Mini sidebar */}
        <div
          style={{
            backgroundColor: isFloatingShell ? 'transparent' : tokens.sider,
            borderRight: isFloatingShell ? 'none' : `1px solid ${tokens.border}`,
            padding: '12px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: tokens.ink,
              padding: '2px 6px 8px',
              borderBottom: `1px solid ${tokens.border}`,
              marginBottom: 2,
            }}
          >
            VanBlog
          </div>
          {['分析概览', '文章管理', '草稿箱', '系统设置'].map((label, index) => {
            const active = index === 1;
            return (
              <div
                key={label}
                style={{
                  fontSize: 11,
                  padding: '5px 8px',
                  borderRadius: radiusMd,
                  backgroundColor: active ? tokens.accentSoft : 'transparent',
                  color: active ? tokens.accent : tokens.inkSecondary,
                  fontWeight: active ? 600 : 400,
                }}
              >
                {label}
              </div>
            );
          })}
        </div>

        {/* Mini workspace + split markdown preview */}
        <div
          data-testid="admin-style-preview-canvas"
          style={{
            margin: isFloatingShell ? '10px 10px 10px 0' : 0,
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            backgroundColor: isFloatingShell ? tokens.surface : 'transparent',
            border: isFloatingShell
              ? `${cardBorderWidth}px solid ${tokens.border}`
              : 'none',
            borderRadius: isFloatingShell ? antd.borderRadiusLG : 0,
            boxShadow: isFloatingShell ? cardShadow : undefined,
          }}
        >
          {/* Mini top card */}
          <div
            style={{
              backgroundColor: tokens.surface,
              border: `${cardBorderWidth}px solid ${tokens.border}`,
              borderRadius: radiusMd,
              padding: 10,
              boxShadow: cardShadow,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600, color: tokens.ink }}>内容概览</span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: radiusSm,
                  backgroundColor: tokens.accent,
                  color: tokens.accentInk,
                }}
              >
                新建文章
              </span>
            </div>
            <div
              style={{
                borderRadius: radiusSm,
                border: `1px solid ${tokens.border}`,
                overflow: 'hidden',
                fontSize: 10,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '4px 8px',
                  backgroundColor: tokens.surfaceSubtle,
                  color: tokens.inkSecondary,
                  fontWeight: 600,
                }}
              >
                <span>文章标题</span>
                <span>状态</span>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '5px 8px',
                  color: tokens.ink,
                }}
              >
                <span>架构演进手记</span>
                <span style={{ color: tokens.success }}>已发布</span>
              </div>
            </div>
          </div>

          {/* Mini split markdown editor & preview */}
          <div
            data-testid="admin-style-editor-preview-box"
            style={{
              backgroundColor: tokens.surface,
              border: `${cardBorderWidth}px solid ${tokens.border}`,
              borderRadius: radiusMd,
              overflow: 'hidden',
              boxShadow: cardShadow,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '5px 9px',
                backgroundColor: tokens.surfaceSubtle,
                borderBottom: `1px solid ${tokens.border}`,
                fontSize: 10,
                color: tokens.inkSecondary,
              }}
            >
              <span>双栏编辑预览（{codeDef?.label || config.editor.codeTheme}）</span>
              <span>{config.editor.maxWidthCh}ch</span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                minHeight: 112,
              }}
            >
              {/* Left Markdown source */}
              <div
                style={{
                  padding: 8,
                  backgroundColor: editorTheme.cmBg,
                  borderRight: `1px solid ${tokens.border}`,
                  fontFamily: antd.fontFamilyCode,
                  fontSize: 10,
                  lineHeight: 1.55,
                  color: editorTheme.cmText,
                }}
              >
                <div style={{ color: editorTheme.cmHeader, fontWeight: 600 }}>## 工作台写作</div>
                <div style={{ color: editorTheme.cmQuote }}>&gt; 专注高对比与柔和层次</div>
                <div style={{ color: editorTheme.cmMuted }}>
                  ```ts
                  <br />
                  <span style={{ color: editorTheme.cmKeyword }}>const</span> mode ={' '}
                  <span style={{ color: editorTheme.cmString }}>'{config.editor.previewMode}'</span>;
                  <br />
                  ```
                </div>
              </div>

              {/* Right rendered preview */}
              <div
                style={{
                  padding: 8,
                  backgroundColor: previewSurface,
                  color: previewInk,
                  fontFamily:
                    config.editor.previewMode === 'writing-paper'
                      ? compiled.chromeVars['--admin-font-writing']
                      : antd.fontFamily,
                  fontSize: 10,
                  lineHeight: 1.55,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 11, color: previewInk, marginBottom: 4 }}>
                  工作台写作
                </div>
                <div
                  style={{
                    backgroundColor: previewQuoteBg,
                    borderLeft: `2px solid ${previewQuoteBorder}`,
                    color: previewMuted,
                    padding: '3px 6px',
                    borderRadius: radiusSm,
                    marginBottom: 5,
                  }}
                >
                  引用{' '}
                  <code
                    style={{
                      backgroundColor: editorTheme.inlineCodeBg,
                      color: editorTheme.inlineCodeInk,
                      padding: '0 3px',
                      borderRadius: 3,
                    }}
                  >
                    inline
                  </code>
                </div>
                <div
                  style={{
                    backgroundColor: previewCodeTokens.panelBg,
                    border: `1px solid ${previewCodeTokens.panelBorder}`,
                    color: previewCodeTokens.bodyText,
                    borderRadius: radiusSm,
                    padding: '4px 6px',
                    fontFamily: antd.fontFamilyCode,
                    fontSize: 9.5,
                  }}
                >
                  <span style={{ color: previewCodeTokens.keyword }}>const</span>{' '}
                  <span style={{ color: previewCodeTokens.title }}>ok</span> ={' '}
                  <span style={{ color: previewCodeTokens.string }}>'ready'</span>;
                  <span style={{ color: previewAccent }}> {'/* accent */'}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
