import { getSurfacePresetById } from './surfaces.js';
import type { StyleConfigV1, StylePresetDefinition } from './types.js';

function cloneSurface(id: 'crisp' | 'card-soft' | 'paper-editorial' | 'glass-modern') {
  const preset = getSurfacePresetById(id);
  if (!preset) {
    throw new Error(`Missing built-in surface preset: ${id}`);
  }
  return { ...preset.config };
}

export const STYLE_PRESETS: readonly StylePresetDefinition[] = [
  {
    id: 'observatory',
    label: 'Observatory 默认',
    description: '冷清克制的工程师文档与博客默认组合，昼夜模式均保证高对比阅读',
    config: {
      version: 1,
      presetId: 'observatory',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'observatory-light',
      darkPaletteId: 'observatory-dark',
      surfaceId: 'crisp',
      surface: cloneSurface('crisp'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'geek-terminal',
    label: '黑绿终端极客',
    description: '纯黑底透白配荧光绿信号色，硬朗实底顶栏，呈现强烈极客工位感',
    config: {
      version: 1,
      presetId: 'geek-terminal',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'warm-ink',
      darkPaletteId: 'obsidian-emerald',
      surfaceId: 'crisp',
      surface: cloneSurface('crisp'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'solid',
      },
    },
  },
  {
    id: 'forest-signal',
    label: '森林信号',
    description: '深森林绿叠加亮绿交互点缀与温润大圆角，采用杂志网格呈现图文节奏',
    config: {
      version: 1,
      presetId: 'forest-signal',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'silver-mist',
      darkPaletteId: 'forest-neon',
      surfaceId: 'card-soft',
      surface: cloneSurface('card-soft'),
      layout: {
        home: 'magazine-grid',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'editorial-print',
    label: '暖白墨黑刊物',
    description: '羊皮纸暖白配纯墨黑正文与衬线字形，单栏沉浸排布如翻阅独立刊物',
    config: {
      version: 1,
      presetId: 'editorial-print',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'warm-ink',
      darkPaletteId: 'charcoal-lime',
      surfaceId: 'paper-editorial',
      surface: cloneSurface('paper-editorial'),
      layout: {
        home: 'minimal-list',
        post: 'focus',
        navbar: 'minimal',
      },
    },
  },
  {
    id: 'crimson-studio',
    label: '冷白正红锋芒',
    description: '清冽冷白配银灰结构线与鲜明正红焦点，克制精准而极具辨识度',
    config: {
      version: 1,
      presetId: 'crimson-studio',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'frost-crimson',
      darkPaletteId: 'charcoal-lime',
      surfaceId: 'crisp',
      surface: cloneSurface('crisp'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'solid',
      },
    },
  },
  {
    id: 'nordic-citron',
    label: '冰白灰蓝柠黄',
    description: '冰白与冷灰蓝撞柠檬黄徽标高亮，配杂志卡片网格营造现代活泼格调',
    config: {
      version: 1,
      presetId: 'nordic-citron',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'ice-citron',
      darkPaletteId: 'slate-ember',
      surfaceId: 'card-soft',
      surface: cloneSurface('card-soft'),
      layout: {
        home: 'magazine-grid',
        post: 'focus',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'ember-console',
    label: '深蓝余烬控制台',
    description: '深蓝灰底座衬托冷静灰字与炽热亮橙主色，毛玻璃质感与紧凑面板契合代码书写',
    config: {
      version: 1,
      presetId: 'ember-console',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'cloud-neutral',
      darkPaletteId: 'slate-ember',
      surfaceId: 'glass-modern',
      surface: cloneSurface('glass-modern'),
      layout: {
        home: 'magazine-grid',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'pine-studio',
    label: '墨绿酸绿工坊',
    description: '墨绿与银灰的冷静质感叠加锋利酸绿与单栏极简版面，沉静而现代',
    config: {
      version: 1,
      presetId: 'pine-studio',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'cloud-neutral',
      darkPaletteId: 'pine-acid',
      surfaceId: 'glass-modern',
      surface: cloneSurface('glass-modern'),
      layout: {
        home: 'minimal-list',
        post: 'focus',
        navbar: 'minimal',
      },
    },
  },
  {
    id: 'apple-clarity',
    label: '苹果澄明',
    description: '冷清柔白卡片叠加交互蓝与吸顶毛玻璃导航，留白舒展而克制',
    config: {
      version: 1,
      presetId: 'apple-clarity',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'apple-clarity',
      darkPaletteId: 'linear-obsidian',
      surfaceId: 'card-soft',
      surface: {
        radius: 'md',
        elevation: 'subtle',
        typography: 'sans-editorial',
        density: 'comfortable',
      },
      layout: {
        home: 'minimal-list',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'linear-craft',
    label: 'Linear 石墨工坊',
    description: '极细石墨灰阶与克制靛紫强调色，搭配实底顶栏与经典目录双栏结构',
    config: {
      version: 1,
      presetId: 'linear-craft',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'apple-clarity',
      darkPaletteId: 'linear-obsidian',
      surfaceId: 'crisp',
      surface: cloneSurface('crisp'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'solid',
      },
    },
  },
];

const PRESET_INDEX = new Map(STYLE_PRESETS.map((preset) => [preset.id, preset]));

export const DEFAULT_STYLE_CONFIG: StyleConfigV1 = STYLE_PRESETS[0].config;

export function getStylePresetById(id: string | undefined | null): StylePresetDefinition | undefined {
  if (!id) {
    return undefined;
  }
  return PRESET_INDEX.get(id);
}
