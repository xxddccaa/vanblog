import { getAdminPaletteById } from './palettes.js';
import type {
  AdminChromeDensity,
  AdminChromeElevation,
  AdminChromeRadius,
  AdminChromeTypography,
  AdminCodeThemeId,
  AdminEditorPreviewMode,
  AdminStyleConfigV1,
  AdminStylePresetDefinition,
} from './types.js';

export interface AdminOptionMetadata<T extends string> {
  id: T;
  label: string;
  description: string;
}

export const ADMIN_CHROME_RADIUS_OPTIONS: readonly AdminOptionMetadata<AdminChromeRadius>[] = [
  { id: 'sharp', label: '利落微圆角', description: '4px/6px 紧凑倒角，偏工具工程风。' },
  { id: 'balanced', label: '现代适中', description: '8px/12px 均衡圆角，macOS Studio 推荐值。' },
  { id: 'soft', label: '柔和温润', description: '12px/16px 柔和圆角，视觉包裹感更强。' },
];

export const ADMIN_CHROME_ELEVATION_OPTIONS: readonly AdminOptionMetadata<AdminChromeElevation>[] = [
  { id: 'bordered', label: '极简细边', description: '靠 1px 清晰边框区隔层级，接近 Linear 质感。' },
  { id: 'elevated', label: '轻浮卡片', description: '带柔和环境阴影的卡片层级，区块边界更立体。' },
  { id: 'translucent', label: '轻磨砂侧栏', description: '侧栏启用轻磨砂与通透细边，还原桌面 Studio 手感。' },
];

export const ADMIN_CHROME_DENSITY_OPTIONS: readonly AdminOptionMetadata<AdminChromeDensity>[] = [
  { id: 'compact', label: '高密紧凑', description: '启用 Ant Design 紧凑控件尺寸，一屏容纳更多数据。' },
  { id: 'comfortable', label: '标准舒适', description: '默认控件高度与留白比例，兼顾浏览与操作精度。' },
  { id: 'relaxed', label: '舒展宽松', description: '更大内边距与呼吸空间，长时间写作更放松。' },
];

export const ADMIN_CHROME_TYPOGRAPHY_OPTIONS: readonly AdminOptionMetadata<AdminChromeTypography>[] =
  [
    {
      id: 'sans-studio',
      label: '系统无衬线',
      description: '优先系统界面字体，数字使用等宽对齐特性，清晰耐看。',
    },
    {
      id: 'mono-accent',
      label: '等宽技术徽标',
      description: '表格编号、代码片段与路径信息更突出的极客工作室字体栈。',
    },
    {
      id: 'editorial-writing',
      label: '写作衬线混合',
      description: '界面保持干净无衬线，正文写作与纸感预览偏向舒展阅读字族。',
    },
  ];

export const ADMIN_EDITOR_PREVIEW_OPTIONS: readonly AdminOptionMetadata<AdminEditorPreviewMode>[] =
  [
    {
      id: 'follow-admin',
      label: '跟随后台风格',
      description: '预览区与编辑区统一使用当前后台工作台色盘，左右过渡自然。',
    },
    {
      id: 'writing-paper',
      label: '专注纸感',
      description: '低眩光纸感底色配合舒适阅读行宽居中排版，适合长文沉浸写作。',
    },
    {
      id: 'match-site',
      label: '模拟前台实景',
      description: '应用读者端风格引擎真实配色与版式，发布前所见即所得。',
    },
  ];

export const ADMIN_CODE_THEME_OPTIONS: readonly AdminOptionMetadata<AdminCodeThemeId>[] = [
  { id: 'one-dark-pro', label: 'One Dark Pro', description: '深底高识别度代码语法高亮。' },
  { id: 'github-clean', label: 'GitHub Clean', description: '浅灰洁净高亮与 Dark Dimmed 自动配对。' },
  { id: 'nord-frost', label: 'Nord Frost', description: '柔和北欧极夜石板蓝语法配色。' },
  { id: 'warm-ink', label: 'Warm Ink', description: '护眼暖灰纸感与低对比暖黑代码块。' },
];

function createPresetConfig(input: {
  presetId: AdminStyleConfigV1['presetId'];
  lightPaletteId: string;
  darkPaletteId: string;
  chrome: AdminStyleConfigV1['chrome'];
  editor: AdminStyleConfigV1['editor'];
}): AdminStyleConfigV1 {
  const lightPalette = getAdminPaletteById(input.lightPaletteId, 'light')!;
  const darkPalette = getAdminPaletteById(input.darkPaletteId, 'dark')!;

  return {
    version: 1,
    presetId: input.presetId,
    lightPaletteId: input.lightPaletteId,
    darkPaletteId: input.darkPaletteId,
    chrome: { ...input.chrome },
    editor: { ...input.editor },
    lightPrimaryColor: lightPalette.tokens.accent,
    darkPrimaryColor: darkPalette.tokens.accent,
    lightBackgroundColor: lightPalette.tokens.canvas,
    darkBackgroundColor: darkPalette.tokens.canvas,
  };
}

export const DEFAULT_ADMIN_STYLE_CONFIG: AdminStyleConfigV1 = createPresetConfig({
  presetId: 'macos-studio',
  lightPaletteId: 'macos-studio-light',
  darkPaletteId: 'macos-studio-dark',
  chrome: {
    radius: 'balanced',
    elevation: 'translucent',
    density: 'comfortable',
    typography: 'sans-studio',
  },
  editor: {
    previewMode: 'follow-admin',
    codeTheme: 'one-dark-pro',
    maxWidthCh: 74,
  },
});

export const ADMIN_STYLE_PRESETS: readonly AdminStylePresetDefinition[] = [
  {
    id: 'macos-studio',
    label: 'macOS Studio',
    description: '中性浅灰工作台搭配轻磨砂侧栏与系统蓝，日常写作与管理最均衡。',
    config: DEFAULT_ADMIN_STYLE_CONFIG,
  },
  {
    id: 'linear-graphite',
    label: 'Linear Graphite',
    description: '极低饱和冷灰 + 1px 利落细边 + Indigo 强调，偏工程效率工具质感。',
    config: createPresetConfig({
      presetId: 'linear-graphite',
      lightPaletteId: 'linear-graphite-light',
      darkPaletteId: 'linear-graphite-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'compact',
        typography: 'mono-accent',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'github-clean',
        maxWidthCh: 76,
      },
    }),
  },
  {
    id: 'warm-paper',
    label: 'Warm Paper',
    description: '暖米纸面配合柔金琥珀与专注阅读行宽，减少长时间写作眩光疲劳。',
    config: createPresetConfig({
      presetId: 'warm-paper',
      lightPaletteId: 'warm-paper-light',
      darkPaletteId: 'warm-paper-dark',
      chrome: {
        radius: 'soft',
        elevation: 'elevated',
        density: 'relaxed',
        typography: 'editorial-writing',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'warm-ink',
        maxWidthCh: 72,
      },
    }),
  },
  {
    id: 'nordic-mist',
    label: 'Nordic Mist',
    description: '海盐冷蓝灰 surface 与深海青点缀，冷静克制且边界通透。',
    config: createPresetConfig({
      presetId: 'nordic-mist',
      lightPaletteId: 'nordic-mist-light',
      darkPaletteId: 'nordic-mist-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'elevated',
        density: 'comfortable',
        typography: 'sans-studio',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'nord-frost',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'botanical-sage',
    label: 'Botanical Sage',
    description: '柔和鼠尾草微绿底色与深苔藓暗色配对，专注内容梳理不刺眼。',
    config: createPresetConfig({
      presetId: 'botanical-sage',
      lightPaletteId: 'botanical-sage-light',
      darkPaletteId: 'botanical-sage-dark',
      chrome: {
        radius: 'soft',
        elevation: 'translucent',
        density: 'comfortable',
        typography: 'editorial-writing',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'nord-frost',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'high-contrast-mono',
    label: 'High-Contrast Mono',
    description: '黑白灰高对比工作台，去除多余色彩干扰，适合审校与长文编辑。',
    config: createPresetConfig({
      presetId: 'high-contrast-mono',
      lightPaletteId: 'high-contrast-mono-light',
      darkPaletteId: 'high-contrast-mono-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'comfortable',
        typography: 'mono-accent',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'github-clean',
        maxWidthCh: 76,
      },
    }),
  },
];

export function getAdminStylePresetById(id: string): AdminStylePresetDefinition | undefined {
  return ADMIN_STYLE_PRESETS.find((item) => item.id === id);
}
