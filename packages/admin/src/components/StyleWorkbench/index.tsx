import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Segmented,
  Space,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  compileStyleConfig,
  DARK_PALETTES,
  DEFAULT_STYLE_CONFIG,
  getSurfacePresetById,
  HOME_LAYOUTS,
  LIGHT_PALETTES,
  NAVBAR_STYLES,
  normalizeHexColor,
  normalizeStyleConfig,
  parseStyleConfigJson,
  POST_LAYOUTS,
  serializeStyleConfigJson,
  STYLE_PRESETS,
  SURFACE_PRESETS,
  type PaletteDefinition,
  type PaletteTokenKey,
  type StyleConfigV1,
  type StyleMode,
  type SurfaceConfig,
  type SurfaceId,
  type VisitorSwitchMode,
} from '@vanblog/style-engine';
import PreviewPanel, { SwatchStrip } from './PreviewPanel';
import HelpTip from '../HelpTip';

const { Text, Paragraph } = Typography;

const OVERRIDE_FIELDS: ReadonlyArray<{
  key: PaletteTokenKey;
  label: string;
}> = [
  { key: 'bg', label: '页面底色 (bg)' },
  { key: 'surface', label: '卡片表面 (surface)' },
  { key: 'ink', label: '主文字色 (ink)' },
  { key: 'accent', label: '品牌主色 (accent)' },
  { key: 'accentSoft', label: '主色浅底 (accentSoft)' },
  { key: 'codeBg', label: '代码块底色 (codeBg)' },
  { key: 'quoteBorder', label: '引用描边 (quoteBorder)' },
  { key: 'inlineCodeBg', label: '行内代码底色 (inlineCodeBg)' },
  { key: 'inlineCodeInk', label: '行内代码字色 (inlineCodeInk)' },
  { key: 'mdHeading1', label: '一级标题色 (mdHeading1)' },
  { key: 'mdHeading2', label: '二级标题色 (mdHeading2)' },
  { key: 'mdHeading3', label: '三级标题色 (mdHeading3)' },
  { key: 'mdHeading4', label: '四级标题色 (mdHeading4)' },
  { key: 'mdHeading5', label: '五级标题色 (mdHeading5)' },
  { key: 'mdHeading6', label: '六级标题色 (mdHeading6)' },
  { key: 'mdStrong', label: '加粗强调色 (mdStrong)' },
  { key: 'mdEmphasis', label: '斜体强调色 (mdEmphasis)' },
  { key: 'mdListMarker', label: '列表序号/圆点 (mdListMarker)' },
];

function SelectionTile(props: {
  selected: boolean;
  onClick: () => void;
  title: React.ReactNode;
  description?: string;
  extra?: React.ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.selected}
      data-testid={props.testId}
      onClick={props.onClick}
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-start',
        textAlign: 'left',
        padding: '10px 12px',
        borderRadius: 'var(--admin-radius-md)',
        cursor: 'pointer',
        color: 'var(--admin-ink)',
        backgroundColor: props.selected ? 'var(--admin-accent-soft)' : 'var(--admin-surface-bg)',
        borderStyle: 'solid',
        borderWidth: props.selected ? 1.5 : 1,
        borderColor: props.selected ? 'var(--admin-accent)' : 'var(--admin-border)',
        transition: 'border-color 0.15s ease, background-color 0.15s ease',
      }}
    >
      <div
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: props.description ? 4 : 0,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 13 }}>{props.title}</span>
        {props.extra}
      </div>
      {props.description ? (
        <div style={{ fontSize: 12, color: 'var(--admin-ink-secondary)', lineHeight: 1.45 }}>
          {props.description}
        </div>
      ) : null}
    </button>
  );
}

export default function StyleWorkbench(props: {
  value?: StyleConfigV1 | null;
  onChange: (next: StyleConfigV1) => void;
  siteName?: string;
  onSave?: () => void;
  onReset?: () => void;
  saving?: boolean;
}) {
  const config = useMemo(() => normalizeStyleConfig(props.value), [props.value]);
  const [previewMode, setPreviewMode] = useState<StyleMode>(config.defaultMode);
  const [presetModeFilter, setPresetModeFilter] = useState<'all' | StyleMode>('all');
  const [activeSubTab, setActiveSubTab] = useState<string>('presets');
  const [jsonDraft, setJsonDraft] = useState<string>(() => serializeStyleConfigJson(config));
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);
  const [tokenDrafts, setTokenDrafts] = useState<Partial<Record<PaletteTokenKey, string>>>({});

  const compiled = useMemo(() => compileStyleConfig(config), [config]);

  useEffect(() => {
    setJsonDraft(serializeStyleConfigJson(config));
    setJsonErrors([]);
  }, [config]);

  const emitConfig = (next: StyleConfigV1) => {
    props.onChange(normalizeStyleConfig(next));
  };

  const handlePreviewModeChange = (nextMode: StyleMode) => {
    setTokenDrafts({});
    setPreviewMode(nextMode);
  };

  const handleSelectPreset = (presetConfig: StyleConfigV1) => {
    setTokenDrafts({});
    setPreviewMode(presetConfig.defaultMode);
    emitConfig({
      ...presetConfig,
      customTokens: undefined,
    });
  };

  const handleSelectPalette = (palette: PaletteDefinition) => {
    setTokenDrafts({});
    const nextOverrides = { ...(config.customTokens || {}) };
    if (palette.mode === 'light') {
      delete nextOverrides.light;
    } else {
      delete nextOverrides.dark;
    }
    const hasOverrides = Boolean(nextOverrides.light || nextOverrides.dark);
    emitConfig({
      ...config,
      presetId: 'custom',
      ...(palette.mode === 'light'
        ? { lightPaletteId: palette.id }
        : { darkPaletteId: palette.id }),
      ...(hasOverrides ? { customTokens: nextOverrides } : { customTokens: undefined }),
    });
  };

  const emitTokenOverride = (key: PaletteTokenKey, cleanHex: string) => {
    const prevCustom = config.customTokens || {};
    const modeMap = { ...(prevCustom[previewMode] || {}), [key]: cleanHex };
    emitConfig({
      ...config,
      presetId: 'custom',
      customTokens: {
        ...prevCustom,
        [previewMode]: modeMap,
      },
    });
  };

  const clearTokenDraft = (key: PaletteTokenKey) => {
    setTokenDrafts((prev) => {
      if (!(key in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleColorPickerChange = (key: PaletteTokenKey, rawHex: string) => {
    const cleanHex = normalizeHexColor(rawHex);
    if (!cleanHex) {
      return;
    }
    clearTokenDraft(key);
    emitTokenOverride(key, cleanHex);
  };

  const handleTokenTextChange = (key: PaletteTokenKey, rawHex: string) => {
    setTokenDrafts((prev) => ({ ...prev, [key]: rawHex }));
    // Only live-commit full 6-digit hex codes while typing so shorthand like #123 is never expanded mid-keystroke.
    const trimmed = rawHex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      emitTokenOverride(key, trimmed.toLowerCase());
    }
  };

  const handleTokenTextCommit = (key: PaletteTokenKey) => {
    const draft = tokenDrafts[key];
    if (draft === undefined) {
      return;
    }
    const cleanHex = normalizeHexColor(draft);
    if (!cleanHex) {
      return;
    }
    clearTokenDraft(key);
    if (cleanHex !== activeTokens[key]) {
      emitTokenOverride(key, cleanHex);
    }
  };

  const handleClearModeOverrides = () => {
    if (!config.customTokens?.[previewMode]) {
      return;
    }
    const nextCustom = { ...config.customTokens };
    delete nextCustom[previewMode];
    const hasRemaining = Boolean(nextCustom.light || nextCustom.dark);
    setTokenDrafts({});
    emitConfig({
      ...config,
      presetId: 'custom',
      customTokens: hasRemaining ? nextCustom : undefined,
    });
  };

  const handleSelectSurfacePreset = (surfaceId: SurfaceId) => {
    const preset = getSurfacePresetById(surfaceId);
    if (!preset) {
      return;
    }
    emitConfig({
      ...config,
      presetId: 'custom',
      surfaceId: preset.id,
      surface: { ...preset.config },
    });
  };

  const handleSurfaceFieldChange = <K extends keyof SurfaceConfig>(
    field: K,
    val: SurfaceConfig[K],
  ) => {
    emitConfig({
      ...config,
      presetId: 'custom',
      surface: {
        ...config.surface,
        [field]: val,
      },
    });
  };

  const handleCopyJson = async () => {
    const text = serializeStyleConfigJson(config);
    try {
      await navigator.clipboard.writeText(text);
      message.success('配置 JSON 已复制到剪贴板');
    } catch {
      message.info('当前环境不支持自动复制，请在下方文本框手动复制');
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([serializeStyleConfigJson(config)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vanblog-style.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyJson = () => {
    const parsed = parseStyleConfigJson(jsonDraft);
    if ('errors' in parsed) {
      setJsonErrors(parsed.errors);
      return;
    }
    setJsonErrors([]);
    setTokenDrafts({});
    setPreviewMode(parsed.config.defaultMode);
    props.onChange(parsed.config);
    message.success('风格 JSON 校验通过并已应用到预览区（请点击保存生效到前台）');
  };

  const activeTokens = previewMode === 'dark' ? compiled.darkTokens : compiled.lightTokens;
  const hasModeOverrides = Boolean(config.customTokens?.[previewMode]);
  const filteredPresets = useMemo(
    () =>
      presetModeFilter === 'all'
        ? STYLE_PRESETS
        : STYLE_PRESETS.filter((preset) => preset.config.defaultMode === presetModeFilter),
    [presetModeFilter],
  );

  const tabItems = [
    {
      key: 'presets',
      label: '风格预设',
      children: (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            width: '100%',
            minWidth: 0,
          }}
        >
          <div
            data-testid="preset-mode-filter-scroll"
            style={{
              width: '100%',
              maxWidth: '100%',
              minWidth: 0,
              overflowX: 'auto',
              WebkitOverflowScrolling: 'touch',
              paddingBottom: 2,
            }}
          >
            <Segmented
              size="small"
              data-testid="preset-mode-filter"
              value={presetModeFilter}
              onChange={(val) => setPresetModeFilter(val as 'all' | StyleMode)}
              options={[
                { label: `全部 (${STYLE_PRESETS.length})`, value: 'all' },
                { label: '默认亮色', value: 'light' },
                { label: '默认暗色', value: 'dark' },
              ]}
            />
          </div>
          <Row gutter={[12, 12]}>
            {filteredPresets.map((preset) => {
              const selected = config.presetId === preset.id;
              const lightPal = LIGHT_PALETTES.find((p) => p.id === preset.config.lightPaletteId);
              const darkPal = DARK_PALETTES.find((p) => p.id === preset.config.darkPaletteId);
              const swatches =
                preset.config.defaultMode === 'dark'
                  ? darkPal?.swatches || []
                  : lightPal?.swatches || [];
              return (
                <Col xs={24} sm={12} key={preset.id}>
                  <SelectionTile
                    testId={`preset-card-${preset.id}`}
                    selected={selected}
                    onClick={() => handleSelectPreset(preset.config)}
                    title={preset.label}
                    extra={
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: 11,
                            lineHeight: '16px',
                            padding: '0 5px',
                            borderRadius: 'var(--admin-radius-sm)',
                            border: '1px solid var(--admin-border)',
                            color: 'var(--admin-ink-secondary)',
                            backgroundColor: 'var(--admin-surface-bg-subtle)',
                          }}
                        >
                          {preset.config.defaultMode === 'dark' ? '暗' : '亮'}
                        </span>
                        <SwatchStrip swatches={swatches} />
                      </span>
                    }
                    description={preset.description}
                  />
                </Col>
              );
            })}
          </Row>
        </div>
      ),
    },
    {
      key: 'palettes',
      label: '配色与微调',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Row gutter={[12, 12]}>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                站点默认明暗模式
              </Text>
              <Segmented
                block
                value={config.defaultMode}
                onChange={(val) => {
                  const nextMode = val as StyleMode;
                  setPreviewMode(nextMode);
                  emitConfig({ ...config, defaultMode: nextMode });
                }}
                options={[
                  { label: '默认亮色', value: 'light' },
                  { label: '默认暗色', value: 'dark' },
                ]}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                访客前端切换权限
              </Text>
              <Segmented
                block
                value={config.visitorSwitch}
                onChange={(val) =>
                  emitConfig({ ...config, visitorSwitch: val as VisitorSwitchMode })
                }
                options={[
                  { label: '仅明暗', value: 'light-dark' },
                  { label: '允许换风格', value: 'presets' },
                  { label: '完全锁定', value: 'locked' },
                ]}
              />
            </Col>
          </Row>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              {`亮色配色方案（${LIGHT_PALETTES.length} 套）`}
            </Text>
            <Row gutter={[10, 10]}>
              {LIGHT_PALETTES.map((palette) => (
                <Col xs={24} sm={12} key={palette.id}>
                  <SelectionTile
                    testId={`palette-light-${palette.id}`}
                    selected={config.lightPaletteId === palette.id}
                    onClick={() => {
                      setPreviewMode('light');
                      handleSelectPalette(palette);
                    }}
                    title={palette.label}
                    extra={<SwatchStrip swatches={palette.swatches} />}
                    description={palette.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              {`暗色配色方案（${DARK_PALETTES.length} 套）`}
            </Text>
            <Row gutter={[10, 10]}>
              {DARK_PALETTES.map((palette) => (
                <Col xs={24} sm={12} key={palette.id}>
                  <SelectionTile
                    testId={`palette-dark-${palette.id}`}
                    selected={config.darkPaletteId === palette.id}
                    onClick={() => {
                      setPreviewMode('dark');
                      handleSelectPalette(palette);
                    }}
                    title={palette.label}
                    extra={<SwatchStrip swatches={palette.swatches} />}
                    description={palette.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <Card
            size="small"
            title={`细节颜色覆盖（当前正在编辑：${previewMode === 'dark' ? '暗色模式' : '亮色模式'}）`}
            extra={
              hasModeOverrides ? (
                <Button size="small" onClick={handleClearModeOverrides}>
                  清除当前模式覆盖
                </Button>
              ) : null
            }
          >
            <Row gutter={[12, 10]}>
              {OVERRIDE_FIELDS.map((field) => {
                const currentHex = activeTokens[field.key];
                const draftVal = tokenDrafts[field.key] ?? currentHex;
                const isInvalidDraft =
                  Boolean(tokenDrafts[field.key]) && !normalizeHexColor(tokenDrafts[field.key]);
                return (
                  <Col xs={24} sm={12} key={field.key}>
                    <div style={{ fontSize: 12, marginBottom: 4 }}>{field.label}</div>
                    <Space.Compact style={{ width: '100%' }}>
                      <input
                        type="color"
                        aria-label={`${field.label} picker`}
                        value={normalizeHexColor(currentHex) ?? currentHex}
                        onChange={(e) => handleColorPickerChange(field.key, e.target.value)}
                        style={{
                          width: 34,
                          height: 32,
                          padding: 2,
                          borderRadius: '6px 0 0 6px',
                          border: '1px solid var(--admin-border-strong)',
                          backgroundColor: 'var(--admin-surface-bg)',
                          cursor: 'pointer',
                        }}
                      />
                      <Input
                        aria-label={`${field.label} hex`}
                        value={draftVal}
                        status={isInvalidDraft ? 'error' : undefined}
                        placeholder="#RRGGBB"
                        onChange={(e) => handleTokenTextChange(field.key, e.target.value)}
                        onBlur={() => handleTokenTextCommit(field.key)}
                        onPressEnter={() => handleTokenTextCommit(field.key)}
                      />
                    </Space.Compact>
                  </Col>
                );
              })}
            </Row>
          </Card>
        </Space>
      ),
    },
    {
      key: 'surface',
      label: '质感与排版',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              质感预设
            </Text>
            <Row gutter={[10, 10]}>
              {SURFACE_PRESETS.map((surface) => (
                <Col xs={24} sm={12} key={surface.id}>
                  <SelectionTile
                    testId={`surface-preset-${surface.id}`}
                    selected={config.surfaceId === surface.id}
                    onClick={() => handleSelectSurfacePreset(surface.id)}
                    title={surface.label}
                    description={surface.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <Row gutter={[12, 12]}>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                圆角尺度
              </Text>
              <Segmented
                block
                value={config.surface.radius}
                onChange={(val) =>
                  handleSurfaceFieldChange('radius', val as SurfaceConfig['radius'])
                }
                options={[
                  { label: '直角', value: 'none' },
                  { label: '微圆', value: 'sm' },
                  { label: '中等', value: 'md' },
                  { label: '大圆角', value: 'lg' },
                ]}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                阴影层次
              </Text>
              <Segmented
                block
                value={config.surface.elevation}
                onChange={(val) =>
                  handleSurfaceFieldChange('elevation', val as SurfaceConfig['elevation'])
                }
                options={[
                  { label: '纯平', value: 'flat' },
                  { label: '轻投影', value: 'subtle' },
                  { label: '悬浮感', value: 'floating' },
                ]}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                字体气质
              </Text>
              <Segmented
                block
                value={config.surface.typography}
                onChange={(val) =>
                  handleSurfaceFieldChange('typography', val as SurfaceConfig['typography'])
                }
                options={[
                  { label: '无衬线', value: 'sans-editorial' },
                  { label: '刊物衬线', value: 'serif-editorial' },
                  { label: '等宽标题', value: 'mono-technical' },
                ]}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Text strong style={{ display: 'block', marginBottom: 6 }}>
                留白密度
              </Text>
              <Segmented
                block
                value={config.surface.density}
                onChange={(val) =>
                  handleSurfaceFieldChange('density', val as SurfaceConfig['density'])
                }
                options={[
                  { label: '紧凑', value: 'compact' },
                  { label: '适中', value: 'comfortable' },
                  { label: '舒展', value: 'relaxed' },
                ]}
              />
            </Col>
          </Row>
        </Space>
      ),
    },
    {
      key: 'layout',
      label: '页面布局',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              首页文章流结构
            </Text>
            <Row gutter={[10, 10]}>
              {HOME_LAYOUTS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`layout-home-${opt.id}`}
                    selected={config.layout.home === opt.id}
                    onClick={() =>
                      emitConfig({
                        ...config,
                        presetId: 'custom',
                        layout: { ...config.layout, home: opt.id },
                      })
                    }
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              文章详情阅读结构
            </Text>
            <Row gutter={[10, 10]}>
              {POST_LAYOUTS.map((opt) => (
                <Col xs={24} sm={12} key={opt.id}>
                  <SelectionTile
                    testId={`layout-post-${opt.id}`}
                    selected={config.layout.post === opt.id}
                    onClick={() =>
                      emitConfig({
                        ...config,
                        presetId: 'custom',
                        layout: { ...config.layout, post: opt.id },
                      })
                    }
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              顶部导航栏风格
            </Text>
            <Row gutter={[10, 10]}>
              {NAVBAR_STYLES.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`layout-navbar-${opt.id}`}
                    selected={config.layout.navbar === opt.id}
                    onClick={() =>
                      emitConfig({
                        ...config,
                        presetId: 'custom',
                        layout: { ...config.layout, navbar: opt.id },
                      })
                    }
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>
        </Space>
      ),
    },
    {
      key: 'json',
      label: 'JSON 导入导出',
      children: (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            可直接分享或备份风格配置 JSON，导入时将严格校验协议版本、调色板 ID 与 Hex 颜色合法性。
          </Paragraph>
          <Space wrap>
            <Button onClick={handleCopyJson}>复制 JSON</Button>
            <Button onClick={handleDownloadJson}>下载 vanblog-style.json</Button>
            <Button
              type="primary"
              data-testid="apply-style-json-btn"
              onClick={handleApplyJson}
            >
              校验并应用 JSON
            </Button>
            <Button
              danger
              onClick={() => {
                setTokenDrafts({});
                setPreviewMode(DEFAULT_STYLE_CONFIG.defaultMode);
                props.onChange(DEFAULT_STYLE_CONFIG);
                message.success('已重置为默认 Observatory 风格（请点击保存生效）');
              }}
            >
              恢复默认 Observatory
            </Button>
          </Space>
          {jsonErrors.length > 0 ? (
            <Alert
              type="error"
              showIcon
              data-testid="json-validation-error"
              message="JSON 校验失败"
              description={
                <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                  {jsonErrors.map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              }
            />
          ) : null}
          <Input.TextArea
            data-testid="style-json-textarea"
            rows={14}
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
          />
        </Space>
      ),
    },
  ];

  return (
    <div>
      {props.onSave || props.onReset ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16,
            paddingBottom: 12,
            borderBottom: '1px solid var(--admin-border)',
          }}
        >
          <Space size={8} wrap>
            <Text strong>当前方案</Text>
            <Tag
              style={{
                color: 'var(--admin-accent)',
                backgroundColor: 'var(--admin-accent-soft)',
                borderColor: 'var(--admin-primary-soft-border)',
              }}
            >
              {config.presetId}
            </Tag>
            <HelpTip
              title="风格引擎说明"
              content="选择一套完整风格组合（包含昼夜配色、圆角材质、排版字体与页面布局）；切换后右侧即时预览，点击“保存配置”生效到前台。"
            />
          </Space>
          <Space size={8}>
            {props.onReset ? (
              <Button
                data-testid="style-workbench-reset-btn"
                onClick={props.onReset}
                disabled={props.saving}
              >
                重置
              </Button>
            ) : null}
            {props.onSave ? (
              <Button
                type="primary"
                data-testid="style-workbench-save-btn"
                loading={props.saving}
                onClick={props.onSave}
              >
                保存配置
              </Button>
            ) : null}
          </Space>
        </div>
      ) : null}
      <Row gutter={[20, 20]} align="top">
        <Col xs={24} lg={14} style={{ minWidth: 0 }}>
          <Tabs
            activeKey={activeSubTab}
            onChange={setActiveSubTab}
            items={tabItems}
          />
        </Col>
        <Col xs={24} lg={10}>
          <PreviewPanel
            compiled={compiled}
            previewMode={previewMode}
            onPreviewModeChange={handlePreviewModeChange}
            siteName={props.siteName}
          />
        </Col>
      </Row>
    </div>
  );
}
