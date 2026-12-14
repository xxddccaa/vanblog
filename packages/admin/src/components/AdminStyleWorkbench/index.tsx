import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Segmented,
  Slider,
  Space,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ADMIN_CHROME_DENSITY_OPTIONS,
  ADMIN_CHROME_ELEVATION_OPTIONS,
  ADMIN_CHROME_RADIUS_OPTIONS,
  ADMIN_CHROME_SHELL_LAYOUT_OPTIONS,
  ADMIN_CHROME_TYPOGRAPHY_OPTIONS,
  ADMIN_CODE_THEME_OPTIONS,
  ADMIN_DARK_PALETTES,
  ADMIN_EDITOR_MAX_WIDTH_MAX,
  ADMIN_EDITOR_MAX_WIDTH_MIN,
  ADMIN_EDITOR_PREVIEW_OPTIONS,
  ADMIN_LIGHT_PALETTES,
  ADMIN_STYLE_PRESETS,
  compileAdminStyleConfig,
  DEFAULT_ADMIN_STYLE_CONFIG,
  normalizeAdminStyleConfig,
  normalizeHexColor,
  parseAdminStyleConfigJson,
  serializeAdminStyleConfigJson,
  type AdminChromeConfig,
  type AdminCodeThemeId,
  type AdminEditorPreviewMode,
  type AdminPaletteDefinition,
  type AdminPaletteTokenKey,
  type AdminStyleConfigV1,
  type AdminStylePresetCategory,
  type StyleConfigV1,
  type StyleMode,
} from '@vanblog/style-engine';
import AdminPreviewPanel, { AdminSwatchStrip } from './AdminPreviewPanel';
import HelpTip from '../HelpTip';

const { Text, Paragraph } = Typography;

const OVERRIDE_FIELDS: ReadonlyArray<{
  key: AdminPaletteTokenKey;
  label: string;
}> = [
  { key: 'canvas', label: '底层画布 (canvas)' },
  { key: 'sider', label: '侧栏底色 (sider)' },
  { key: 'surface', label: '卡片表面 (surface)' },
  { key: 'ink', label: '主文字色 (ink)' },
  { key: 'accent', label: '品牌强调色 (accent)' },
  { key: 'border', label: '细分割线 (border)' },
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
      data-testid={props.testId}
      onClick={props.onClick}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: '10px 12px',
        borderRadius: 'var(--admin-radius-md, 8px)',
        cursor: 'pointer',
        background: props.selected
          ? 'var(--admin-primary-soft-bg, rgba(11, 102, 212, 0.08))'
          : 'var(--admin-surface-bg-subtle, rgba(15, 23, 42, 0.04))',
        border: props.selected ? '1.5px solid var(--admin-primary, #0b66d4)' : '1.5px solid transparent',
        color: 'inherit',
        transition: 'border-color 0.15s ease, background-color 0.15s ease',
      }}
    >
      <div
        style={{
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
        <div style={{ fontSize: 12, opacity: 0.72, lineHeight: 1.45 }}>{props.description}</div>
      ) : null}
    </button>
  );
}

export default function AdminStyleWorkbench(props: {
  value?: Partial<AdminStyleConfigV1> | null;
  onChange: (next: AdminStyleConfigV1) => void;
  siteStyleConfig?: StyleConfigV1 | null;
  activeThemeMode?: StyleMode;
  isDirty?: boolean;
  onSave?: () => void;
  onRevert?: () => void;
  onResetDefault?: () => void;
  saving?: boolean;
}) {
  const config = useMemo(() => normalizeAdminStyleConfig(props.value), [props.value]);
  const [previewMode, setPreviewMode] = useState<StyleMode>(props.activeThemeMode || 'light');
  const [presetCategoryFilter, setPresetCategoryFilter] = useState<
    'all' | AdminStylePresetCategory
  >('all');
  const [activeSubTab, setActiveSubTab] = useState<string>('presets');
  const [jsonDraft, setJsonDraft] = useState<string>(() => serializeAdminStyleConfigJson(config));
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);
  const [tokenDrafts, setTokenDrafts] = useState<Partial<Record<AdminPaletteTokenKey, string>>>({});

  const compiled = useMemo(() => compileAdminStyleConfig(config), [config]);

  useEffect(() => {
    setJsonDraft(serializeAdminStyleConfigJson(config));
    setJsonErrors([]);
  }, [config]);

  useEffect(() => {
    if (props.activeThemeMode) {
      setPreviewMode(props.activeThemeMode);
    }
  }, [props.activeThemeMode]);

  const emitConfig = (next: AdminStyleConfigV1) => {
    props.onChange(normalizeAdminStyleConfig(next));
  };

  const handlePreviewModeChange = (nextMode: StyleMode) => {
    setTokenDrafts({});
    setPreviewMode(nextMode);
  };

  const handleSelectPreset = (presetConfig: AdminStyleConfigV1) => {
    setTokenDrafts({});
    emitConfig({
      ...presetConfig,
      customTokens: undefined,
    });
  };

  const handleSelectPalette = (palette: AdminPaletteDefinition) => {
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

  const emitTokenOverride = (key: AdminPaletteTokenKey, cleanHex: string) => {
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

  const clearTokenDraft = (key: AdminPaletteTokenKey) => {
    setTokenDrafts((prev) => {
      if (!(key in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleColorPickerChange = (key: AdminPaletteTokenKey, rawHex: string) => {
    const cleanHex = normalizeHexColor(rawHex);
    if (!cleanHex) {
      return;
    }
    clearTokenDraft(key);
    emitTokenOverride(key, cleanHex);
  };

  const handleTokenTextChange = (key: AdminPaletteTokenKey, rawHex: string) => {
    setTokenDrafts((prev) => ({ ...prev, [key]: rawHex }));
    const trimmed = rawHex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      emitTokenOverride(key, trimmed.toLowerCase());
    }
  };

  const handleTokenTextCommit = (key: AdminPaletteTokenKey) => {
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

  const handleChromeChange = <K extends keyof AdminChromeConfig>(
    field: K,
    val: AdminChromeConfig[K],
  ) => {
    emitConfig({
      ...config,
      presetId: 'custom',
      chrome: {
        ...config.chrome,
        [field]: val,
      },
    });
  };

  const handleCopyJson = async () => {
    const text = serializeAdminStyleConfigJson(config);
    try {
      await navigator.clipboard.writeText(text);
      message.success('后台风格 JSON 已复制到剪贴板');
    } catch {
      message.info('当前环境不支持自动复制，请在下方文本框手动复制');
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([serializeAdminStyleConfigJson(config)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vanblog-admin-style.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyJson = () => {
    const parsed = parseAdminStyleConfigJson(jsonDraft);
    if ('errors' in parsed) {
      setJsonErrors(parsed.errors);
      return;
    }
    setJsonErrors([]);
    setTokenDrafts({});
    props.onChange(parsed.config);
    message.success('后台风格 JSON 校验通过并已即时预览（点击“保存并生效”写入服务器）');
  };

  const activeTokens = previewMode === 'dark' ? compiled.darkTokens : compiled.lightTokens;
  const hasModeOverrides = Boolean(config.customTokens?.[previewMode]);

  const presetCategoryCounts = useMemo(
    () =>
      ADMIN_STYLE_PRESETS.reduce<Record<AdminStylePresetCategory, number>>(
        (acc, preset) => {
          acc[preset.category] += 1;
          return acc;
        },
        { minimal: 0, editorial: 0, expressive: 0 },
      ),
    [],
  );

  const filteredPresets = useMemo(
    () =>
      presetCategoryFilter === 'all'
        ? ADMIN_STYLE_PRESETS
        : ADMIN_STYLE_PRESETS.filter((preset) => preset.category === presetCategoryFilter),
    [presetCategoryFilter],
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
            data-testid="admin-preset-category-filter-scroll"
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
              data-testid="admin-preset-category-filter"
              value={presetCategoryFilter}
              onChange={(val) => setPresetCategoryFilter(val as 'all' | AdminStylePresetCategory)}
              options={[
                { label: `全部 (${ADMIN_STYLE_PRESETS.length})`, value: 'all' },
                { label: `效率极简 (${presetCategoryCounts.minimal})`, value: 'minimal' },
                { label: `写作护眼 (${presetCategoryCounts.editorial})`, value: 'editorial' },
                { label: `色彩个性 (${presetCategoryCounts.expressive})`, value: 'expressive' },
              ]}
            />
          </div>
          <Row gutter={[12, 12]}>
            {filteredPresets.map((preset) => {
              const selected = config.presetId === preset.id;
              const lightPal = ADMIN_LIGHT_PALETTES.find((p) => p.id === preset.config.lightPaletteId);
              const darkPal = ADMIN_DARK_PALETTES.find((p) => p.id === preset.config.darkPaletteId);
              const swatches =
                previewMode === 'dark' ? darkPal?.swatches || [] : lightPal?.swatches || [];
              return (
                <Col xs={24} sm={12} key={preset.id}>
                  <SelectionTile
                    testId={`admin-preset-card-${preset.id}`}
                    selected={selected}
                    onClick={() => handleSelectPreset(preset.config)}
                    title={preset.label}
                    extra={<AdminSwatchStrip swatches={swatches} />}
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
      label: '调色微调',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              {`亮色工作台配色（${ADMIN_LIGHT_PALETTES.length} 套）`}
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_LIGHT_PALETTES.map((palette) => (
                <Col xs={24} sm={12} key={palette.id}>
                  <SelectionTile
                    testId={`admin-palette-light-${palette.id}`}
                    selected={config.lightPaletteId === palette.id}
                    onClick={() => {
                      setPreviewMode('light');
                      handleSelectPalette(palette);
                    }}
                    title={palette.label}
                    extra={<AdminSwatchStrip swatches={palette.swatches} />}
                    description={palette.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              {`暗色工作台配色（${ADMIN_DARK_PALETTES.length} 套）`}
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_DARK_PALETTES.map((palette) => (
                <Col xs={24} sm={12} key={palette.id}>
                  <SelectionTile
                    testId={`admin-palette-dark-${palette.id}`}
                    selected={config.darkPaletteId === palette.id}
                    onClick={() => {
                      setPreviewMode('dark');
                      handleSelectPalette(palette);
                    }}
                    title={palette.label}
                    extra={<AdminSwatchStrip swatches={palette.swatches} />}
                    description={palette.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <Card
            size="small"
            variant="borderless"
            style={{ background: 'var(--admin-surface-bg-subtle)' }}
            title={`颜色细节覆盖（当前预览：${previewMode === 'dark' ? '暗色模式' : '亮色模式'}）`}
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
                        value={normalizeHexColor(currentHex) || '#000000'}
                        onChange={(e) => handleColorPickerChange(field.key, e.target.value)}
                        style={{
                          width: 34,
                          height: 32,
                          padding: 2,
                          borderRadius: '6px 0 0 6px',
                          border: '1px solid var(--admin-border-strong, #d9d9d9)',
                          background: 'transparent',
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
      key: 'chrome',
      label: '材质与密度',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              布局壳层形态
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CHROME_SHELL_LAYOUT_OPTIONS.map((opt) => (
                <Col xs={24} sm={12} key={opt.id}>
                  <SelectionTile
                    testId={`admin-chrome-shell-${opt.id}`}
                    selected={config.chrome.shellLayout === opt.id}
                    onClick={() => handleChromeChange('shellLayout', opt.id)}
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              圆角气质
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CHROME_RADIUS_OPTIONS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`admin-chrome-radius-${opt.id}`}
                    selected={config.chrome.radius === opt.id}
                    onClick={() => handleChromeChange('radius', opt.id)}
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              表面层次与侧栏材质
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CHROME_ELEVATION_OPTIONS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`admin-chrome-elevation-${opt.id}`}
                    selected={config.chrome.elevation === opt.id}
                    onClick={() => handleChromeChange('elevation', opt.id)}
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              信息密度
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CHROME_DENSITY_OPTIONS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`admin-chrome-density-${opt.id}`}
                    selected={config.chrome.density === opt.id}
                    onClick={() => handleChromeChange('density', opt.id)}
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              字体气质
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CHROME_TYPOGRAPHY_OPTIONS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`admin-chrome-typography-${opt.id}`}
                    selected={config.chrome.typography === opt.id}
                    onClick={() => handleChromeChange('typography', opt.id)}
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
      key: 'editor',
      label: '写作与预览',
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong style={{ display: 'block', marginBottom: 8 }}>
              文章编辑器右侧默认预览模式
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_EDITOR_PREVIEW_OPTIONS.map((opt) => (
                <Col xs={24} sm={8} key={opt.id}>
                  <SelectionTile
                    testId={`admin-editor-preview-${opt.id}`}
                    selected={config.editor.previewMode === opt.id}
                    onClick={() =>
                      emitConfig({
                        ...config,
                        editor: { ...config.editor, previewMode: opt.id as AdminEditorPreviewMode },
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
              后台代码块语法配色
            </Text>
            <Row gutter={[10, 10]}>
              {ADMIN_CODE_THEME_OPTIONS.map((opt) => (
                <Col xs={24} sm={12} key={opt.id}>
                  <SelectionTile
                    testId={`admin-code-theme-${opt.id}`}
                    selected={config.editor.codeTheme === opt.id}
                    onClick={() =>
                      emitConfig({
                        ...config,
                        editor: { ...config.editor, codeTheme: opt.id as AdminCodeThemeId },
                      })
                    }
                    title={opt.label}
                    description={opt.description}
                  />
                </Col>
              ))}
            </Row>
          </div>

          <Card
            size="small"
            variant="borderless"
            style={{ background: 'var(--admin-surface-bg-subtle)' }}
            title={`专注纸感阅读行宽：${config.editor.maxWidthCh} ch`}
          >
            <div data-testid="admin-editor-width-slider-wrap" style={{ padding: '4px 12px 6px' }}>
              <Slider
                min={ADMIN_EDITOR_MAX_WIDTH_MIN}
                max={ADMIN_EDITOR_MAX_WIDTH_MAX}
                step={2}
                value={config.editor.maxWidthCh}
                onChange={(val) =>
                  emitConfig({
                    ...config,
                    editor: { ...config.editor, maxWidthCh: val },
                  })
                }
                marks={{
                  64: { label: '64ch 紧凑', style: { transform: 'translateX(0%)', whiteSpace: 'nowrap' } },
                  74: { label: '74ch 标准', style: { whiteSpace: 'nowrap' } },
                  84: { label: '84ch 宽幅', style: { whiteSpace: 'nowrap' } },
                  96: { label: '96ch 全幅', style: { transform: 'translateX(-100%)', whiteSpace: 'nowrap' } },
                }}
              />
            </div>
          </Card>
        </Space>
      ),
    },
    {
      key: 'json',
      label: 'JSON 导入导出',
      children: (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            支持备份或迁移整套后台工作台配置；导入时严格校验版本、预设 ID 与 Hex 色值合法性。
          </Paragraph>
          <Space wrap>
            <Button onClick={handleCopyJson}>复制 JSON</Button>
            <Button onClick={handleDownloadJson}>下载 vanblog-admin-style.json</Button>
            <Button
              type="primary"
              data-testid="apply-admin-style-json-btn"
              onClick={handleApplyJson}
            >
              校验并应用 JSON
            </Button>
          </Space>
          {jsonErrors.length > 0 ? (
            <Alert
              type="error"
              showIcon
              data-testid="admin-json-validation-error"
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
            data-testid="admin-style-json-textarea"
            rows={14}
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
            style={{ fontFamily: 'var(--admin-font-mono)', fontSize: 12 }}
          />
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
          paddingBottom: 12,
          borderBottom: '1px solid var(--admin-border, rgba(128, 128, 128, 0.16))',
        }}
      >
        <Space size={8} wrap>
          <Text strong>当前后台方案</Text>
          <Tag color="blue" data-testid="admin-style-active-preset">
            {config.presetId}
          </Tag>
          {props.isDirty ? <Tag color="warning">未保存（实时预览中）</Tag> : null}
          <HelpTip
            title="后台风格引擎说明"
            content="控制管理后台与文章编辑器的配色、材质、密度与写作预览，和博客前台读者主题完全独立。修改后会即时应用到当前页面以便体验；离开前如未保存将自动恢复。"
          />
        </Space>
        <Space size={8} wrap>
          {props.onRevert ? (
            <Button
              data-testid="admin-style-revert-btn"
              onClick={props.onRevert}
              disabled={!props.isDirty || props.saving}
            >
              撤销未保存更改
            </Button>
          ) : null}
          {props.onResetDefault ? (
            <Button
              data-testid="admin-style-reset-default-btn"
              onClick={() => {
                setTokenDrafts({});
                props.onResetDefault?.();
              }}
              disabled={props.saving}
            >
              恢复默认 (macOS Studio)
            </Button>
          ) : (
            <Button
              data-testid="admin-style-reset-default-btn"
              onClick={() => {
                setTokenDrafts({});
                props.onChange(DEFAULT_ADMIN_STYLE_CONFIG);
              }}
            >
              恢复默认 (macOS Studio)
            </Button>
          )}
          {props.onSave ? (
            <Button
              type="primary"
              data-testid="admin-style-save-btn"
              loading={props.saving}
              onClick={props.onSave}
            >
              保存并生效
            </Button>
          ) : null}
        </Space>
      </div>

      <Row gutter={[20, 20]} align="top">
        <Col xs={24} lg={14} style={{ minWidth: 0 }}>
          <Tabs activeKey={activeSubTab} onChange={setActiveSubTab} items={tabItems} />
        </Col>
        <Col xs={24} lg={10}>
          <AdminPreviewPanel
            compiled={compiled}
            previewMode={previewMode}
            onPreviewModeChange={handlePreviewModeChange}
            siteStyleConfig={props.siteStyleConfig}
          />
        </Col>
      </Row>
    </div>
  );
}
