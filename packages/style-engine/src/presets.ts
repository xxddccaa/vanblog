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
  {
    id: 'violet-bento',
    label: '紫罗兰甜筒',
    description: '薰衣草奶霜底搭配纯白圆角卡片与杂志网格，轻盈甜润又层次分明',
    config: {
      version: 1,
      presetId: 'violet-bento',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'violet-bento-light',
      darkPaletteId: 'violet-bento-dark',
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
    id: 'catppuccin-lavender',
    label: '猫布奇诺·薰衣草',
    description: '经典猫布奇诺摩卡深色丝绒与薰衣草紫点缀，柔和大圆角搭配经典双栏',
    config: {
      version: 1,
      presetId: 'catppuccin-lavender',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'catppuccin-latte',
      darkPaletteId: 'catppuccin-mocha',
      surfaceId: 'card-soft',
      surface: cloneSurface('card-soft'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'rose-pine',
    label: '玫瑰松木',
    description: '温润复古纸感衬线搭配柔和玫瑰粉紫，单栏专注排版呈现优雅文学感',
    config: {
      version: 1,
      presetId: 'rose-pine',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'rose-pine-dawn',
      darkPaletteId: 'rose-pine-moon',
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
    id: 'tokyo-night',
    label: '东京霓虹夜',
    description: '都市靛蓝夜幕搭配电光霓虹蓝高亮与通透等宽标题，兼顾设计感与工程节奏',
    config: {
      version: 1,
      presetId: 'tokyo-night',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'tokyo-day',
      darkPaletteId: 'tokyo-night-storm',
      surfaceId: 'glass-modern',
      surface: cloneSurface('glass-modern'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'nord-aurora',
    label: '北欧极光',
    description: '极夜石板蓝灰配冰霜青蓝焦点，利落边界与实底顶栏营造冷峻技术质感',
    config: {
      version: 1,
      presetId: 'nord-aurora',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'nord-snow',
      darkPaletteId: 'nord-polar',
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
    id: 'kanagawa-wave',
    label: '神奈川浮世绘',
    description: '玄墨暗潮配古籍米黄正文与浪尖金辉，衬线单栏与悬浮目录相得益彰',
    config: {
      version: 1,
      presetId: 'kanagawa-wave',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'kanagawa-lotus',
      darkPaletteId: 'kanagawa-ink',
      surfaceId: 'paper-editorial',
      surface: cloneSurface('paper-editorial'),
      layout: {
        home: 'minimal-list',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'everforest-moss',
    label: '常青苔林',
    description: '柔和苔原米白纸面叠加森林松绿与温润圆角卡片，久看不累的自然阅读体验',
    config: {
      version: 1,
      presetId: 'everforest-moss',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'everforest-light',
      darkPaletteId: 'everforest-dark',
      surfaceId: 'card-soft',
      surface: cloneSurface('card-soft'),
      layout: {
        home: 'classic-sidebar',
        post: 'with-toc',
        navbar: 'sticky-blur',
      },
    },
  },
  {
    id: 'terracotta-journal',
    label: '赤陶咖啡志',
    description: '亚麻纸面配赤陶焦糖红褐与刊物衬线，杂志双列网格展现独立咖啡志格调',
    config: {
      version: 1,
      presetId: 'terracotta-journal',
      defaultMode: 'light',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'terracotta-linen',
      darkPaletteId: 'terracotta-espresso',
      surfaceId: 'paper-editorial',
      surface: cloneSurface('paper-editorial'),
      layout: {
        home: 'magazine-grid',
        post: 'focus',
        navbar: 'minimal',
      },
    },
  },
  {
    id: 'obsidian-prism',
    label: '暗黑棱镜',
    description: '纯黑画布与炭灰卡片搭配分色 Markdown 语义高亮（蓝紫分级标题、暖黄加粗、亮蓝标号与天蓝行内代码）',
    config: {
      version: 1,
      presetId: 'obsidian-prism',
      defaultMode: 'dark',
      visitorSwitch: 'light-dark',
      lightPaletteId: 'observatory-light',
      darkPaletteId: 'obsidian-prism',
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
