import { getAdminPaletteById } from './palettes.js';
import type {
  AdminChromeDensity,
  AdminChromeElevation,
  AdminChromeRadius,
  AdminChromeShellLayout,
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

export const ADMIN_CHROME_SHELL_LAYOUT_OPTIONS: readonly AdminOptionMetadata<AdminChromeShellLayout>[] =
  [
    {
      id: 'classic',
      label: '经典分栏',
      description: '侧栏与内容区共用整块画布，仅用 1px 分隔线划分边界。',
    },
    {
      id: 'floating',
      label: '悬浮画布',
      description: '侧栏透明融入画布，主内容区成为独立的圆角悬浮卡片。',
    },
  ];

export const ADMIN_CHROME_ELEVATION_OPTIONS: readonly AdminOptionMetadata<AdminChromeElevation>[] = [
  { id: 'bordered', label: '极简细边', description: '靠 1px 清晰边框区隔层级，接近 Linear 质感。' },
  { id: 'elevated', label: '轻浮卡片', description: '带柔和环境阴影的卡片层级，区块边界更立体。' },
  { id: 'translucent', label: '轻磨砂侧栏', description: '侧栏启用轻磨砂与通透细边，还原桌面 Studio 手感。' },
  { id: 'brutal', label: '波普粗框', description: '2px 硬描边配 3px 硬偏移阴影，强对比波普海报质感。' },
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
  { id: 'catppuccin', label: 'Catppuccin', description: 'Latte 奶灰紫与 Mocha 丝绒薰衣草双态语法高亮。' },
  { id: 'rose-pine', label: 'Rosé Pine', description: '晨雾米粉与暗夜紫檀低饱和文艺高亮。' },
  { id: 'tokyo-night', label: 'Tokyo Night', description: '晴雾日间蓝与东京夜幕蓝代码高亮。' },
  { id: 'solarized-craft', label: 'Solarized Craft', description: '经典暖羊皮纸与深海青墨护眼高亮。' },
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
    shellLayout: 'floating',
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
    category: 'minimal',
    config: DEFAULT_ADMIN_STYLE_CONFIG,
  },
  {
    id: 'linear-graphite',
    label: 'Linear Graphite',
    description: '极低饱和冷灰 + 1px 利落细边 + Indigo 强调，偏工程效率工具质感。',
    category: 'minimal',
    config: createPresetConfig({
      presetId: 'linear-graphite',
      lightPaletteId: 'linear-graphite-light',
      darkPaletteId: 'linear-graphite-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'compact',
        typography: 'mono-accent',
        shellLayout: 'classic',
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
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'warm-paper',
      lightPaletteId: 'warm-paper-light',
      darkPaletteId: 'warm-paper-dark',
      chrome: {
        radius: 'soft',
        elevation: 'elevated',
        density: 'relaxed',
        typography: 'editorial-writing',
        shellLayout: 'floating',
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
    category: 'minimal',
    config: createPresetConfig({
      presetId: 'nordic-mist',
      lightPaletteId: 'nordic-mist-light',
      darkPaletteId: 'nordic-mist-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'elevated',
        density: 'comfortable',
        typography: 'sans-studio',
        shellLayout: 'floating',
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
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'botanical-sage',
      lightPaletteId: 'botanical-sage-light',
      darkPaletteId: 'botanical-sage-dark',
      chrome: {
        radius: 'soft',
        elevation: 'translucent',
        density: 'comfortable',
        typography: 'editorial-writing',
        shellLayout: 'floating',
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
    category: 'minimal',
    config: createPresetConfig({
      presetId: 'high-contrast-mono',
      lightPaletteId: 'high-contrast-mono-light',
      darkPaletteId: 'high-contrast-mono-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'comfortable',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'github-clean',
        maxWidthCh: 76,
      },
    }),
  },
  {
    id: 'pop-bento',
    label: 'Pop Bento 糖果活力',
    description: '柔和圆角糖果色块与紫罗兰强调，悬浮画布让总览像一块活泼的便利贴墙。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'pop-bento',
      lightPaletteId: 'pop-bento-light',
      darkPaletteId: 'pop-bento-dark',
      chrome: {
        radius: 'soft',
        elevation: 'elevated',
        density: 'comfortable',
        typography: 'sans-studio',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'one-dark-pro',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'neo-brutal',
    label: 'Neo Brutal 波普硬描边',
    description: '2px 纯黑硬描边与 3px 硬偏移阴影，经典分栏下呈现海报级的强对比。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'neo-brutal',
      lightPaletteId: 'neo-brutal-light',
      darkPaletteId: 'neo-brutal-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'brutal',
        density: 'comfortable',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'github-clean',
        maxWidthCh: 76,
      },
    }),
  },
  {
    id: 'aurora-glass',
    label: 'Aurora Glass 极光玻璃',
    description: '柔和磨砂侧栏与半透明表面配薄荷极光，悬浮画布下层次通透。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'aurora-glass',
      lightPaletteId: 'aurora-glass-light',
      darkPaletteId: 'aurora-glass-dark',
      chrome: {
        radius: 'soft',
        elevation: 'translucent',
        density: 'comfortable',
        typography: 'sans-studio',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'nord-frost',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'acid-terminal',
    label: 'Acid Terminal 酸绿终端',
    description: '等宽技术字体与极简细边配酸绿强调，经典分栏下像一台干净的终端。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'acid-terminal',
      lightPaletteId: 'acid-terminal-light',
      darkPaletteId: 'acid-terminal-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'compact',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'one-dark-pro',
        maxWidthCh: 78,
      },
    }),
  },
  {
    id: 'catppuccin-lavender',
    label: 'Catppuccin 薰衣草紫',
    description: '柔和奶灰紫与丝绒薰衣草强调，比糖果紫更克制耐看的全天候工作台。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'catppuccin-lavender',
      lightPaletteId: 'catppuccin-lavender-light',
      darkPaletteId: 'catppuccin-lavender-dark',
      chrome: {
        radius: 'soft',
        elevation: 'translucent',
        density: 'comfortable',
        typography: 'sans-studio',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'catppuccin',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'rose-pine',
    label: 'Rosé Pine 玫瑰松木',
    description: '低饱和雾粉与暗夜紫檀配色，配合纸感预览与舒展排版，温和专注。',
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'rose-pine',
      lightPaletteId: 'rose-pine-light',
      darkPaletteId: 'rose-pine-dark',
      chrome: {
        radius: 'soft',
        elevation: 'elevated',
        density: 'relaxed',
        typography: 'editorial-writing',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'rose-pine',
        maxWidthCh: 72,
      },
    }),
  },
  {
    id: 'tokyo-night',
    label: 'Tokyo Night 东京夜蓝',
    description: '雾蓝日间版配东京夜蓝暗色工作台，1px 边框与等宽徽标利落高效。',
    category: 'minimal',
    config: createPresetConfig({
      presetId: 'tokyo-night',
      lightPaletteId: 'tokyo-night-light',
      darkPaletteId: 'tokyo-night-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'bordered',
        density: 'compact',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'tokyo-night',
        maxWidthCh: 76,
      },
    }),
  },
  {
    id: 'sakura-studio',
    label: 'Sakura Studio 樱雾粉白',
    description: '极浅樱花奶白配覆盆子玫瑰点缀与轻磨砂侧栏，清爽温柔而不过艳。',
    category: 'expressive',
    config: createPresetConfig({
      presetId: 'sakura-studio',
      lightPaletteId: 'sakura-studio-light',
      darkPaletteId: 'sakura-studio-dark',
      chrome: {
        radius: 'soft',
        elevation: 'translucent',
        density: 'comfortable',
        typography: 'sans-studio',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'rose-pine',
        maxWidthCh: 74,
      },
    }),
  },
  {
    id: 'terracotta-craft',
    label: 'Terracotta 暖陶工作室',
    description: '暖砂纸底配赤陶红棕与舒展留白，呈现独立杂志社的创作氛围。',
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'terracotta-craft',
      lightPaletteId: 'terracotta-craft-light',
      darkPaletteId: 'terracotta-craft-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'elevated',
        density: 'relaxed',
        typography: 'editorial-writing',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'warm-ink',
        maxWidthCh: 72,
      },
    }),
  },
  {
    id: 'espresso-ink',
    label: 'Espresso 浓缩咖啡',
    description: '燕麦奶白与深烘咖啡棕配焦糖金强调，温润耐看的夜间写作伴侣。',
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'espresso-ink',
      lightPaletteId: 'espresso-ink-light',
      darkPaletteId: 'espresso-ink-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'elevated',
        density: 'comfortable',
        typography: 'editorial-writing',
        shellLayout: 'floating',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'warm-ink',
        maxWidthCh: 72,
      },
    }),
  },
  {
    id: 'cobalt-blueprint',
    label: 'Cobalt Blueprint 钴蓝蓝图',
    description: '纯白工程格配深钴蓝与高密紧凑控件，结构清晰适合高频管文与查账。',
    category: 'minimal',
    config: createPresetConfig({
      presetId: 'cobalt-blueprint',
      lightPaletteId: 'cobalt-blueprint-light',
      darkPaletteId: 'cobalt-blueprint-dark',
      chrome: {
        radius: 'sharp',
        elevation: 'bordered',
        density: 'compact',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'follow-admin',
        codeTheme: 'github-clean',
        maxWidthCh: 78,
      },
    }),
  },
  {
    id: 'solarized-craft',
    label: 'Solarized Craft 经典护眼',
    description: '低眩光羊皮纸与深海青墨双态护眼经典，经典分栏下兼具阅读稳定性。',
    category: 'editorial',
    config: createPresetConfig({
      presetId: 'solarized-craft',
      lightPaletteId: 'solarized-craft-light',
      darkPaletteId: 'solarized-craft-dark',
      chrome: {
        radius: 'balanced',
        elevation: 'bordered',
        density: 'comfortable',
        typography: 'mono-accent',
        shellLayout: 'classic',
      },
      editor: {
        previewMode: 'writing-paper',
        codeTheme: 'solarized-craft',
        maxWidthCh: 74,
      },
    }),
  },
];

export function getAdminStylePresetById(id: string): AdminStylePresetDefinition | undefined {
  return ADMIN_STYLE_PRESETS.find((item) => item.id === id);
}
