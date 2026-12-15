import type {
  SurfaceConfig,
  SurfaceDefinition,
  SurfaceDensity,
  SurfaceElevation,
  SurfaceId,
  SurfaceRadius,
  SurfaceTypography,
} from './types.js';

export const RADIUS_TOKEN_MAP: Record<
  SurfaceRadius,
  { sm: string; md: string; lg: string; pill: string }
> = {
  none: { sm: '0px', md: '0px', lg: '0px', pill: '2px' },
  sm: { sm: '4px', md: '6px', lg: '8px', pill: '9999px' },
  md: { sm: '8px', md: '12px', lg: '16px', pill: '9999px' },
  lg: { sm: '12px', md: '18px', lg: '24px', pill: '9999px' },
};

export const ELEVATION_TOKEN_MAP: Record<
  SurfaceElevation,
  { sm: string; md: string; card: string; blur: string }
> = {
  flat: {
    sm: 'none',
    md: 'none',
    card: 'none',
    blur: '0px',
  },
  subtle: {
    sm: '0 1px 2px rgba(15, 23, 42, 0.05)',
    md: '0 4px 12px rgba(15, 23, 42, 0.06)',
    card: '0 2px 8px rgba(15, 23, 42, 0.04)',
    blur: '8px',
  },
  floating: {
    sm: '0 2px 6px rgba(15, 23, 42, 0.08)',
    md: '0 10px 28px -4px rgba(15, 23, 42, 0.12)',
    card: '0 8px 24px -6px rgba(15, 23, 42, 0.10)',
    blur: '14px',
  },
};

const SANS_STACK =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF_STACK =
  '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, Cambria, "Times New Roman", Times, serif';
const MONO_STACK =
  '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export const TYPOGRAPHY_TOKEN_MAP: Record<
  SurfaceTypography,
  { body: string; heading: string; mono: string }
> = {
  'sans-editorial': {
    body: SANS_STACK,
    heading: SANS_STACK,
    mono: MONO_STACK,
  },
  'serif-editorial': {
    body: SERIF_STACK,
    heading: SERIF_STACK,
    mono: MONO_STACK,
  },
  'mono-technical': {
    body: SANS_STACK,
    heading: MONO_STACK,
    mono: MONO_STACK,
  },
};

export const DENSITY_TOKEN_MAP: Record<
  SurfaceDensity,
  {
    cardPaddingX: string;
    cardPaddingY: string;
    sectionGap: string;
    proseLineHeight: string;
    containerMax: string;
  }
> = {
  compact: {
    cardPaddingX: '1.125rem',
    cardPaddingY: '0.875rem',
    sectionGap: '0.875rem',
    proseLineHeight: '1.62',
    containerMax: '74rem',
  },
  comfortable: {
    cardPaddingX: '1.5rem',
    cardPaddingY: '1.25rem',
    sectionGap: '1.25rem',
    proseLineHeight: '1.68',
    containerMax: '76rem',
  },
  relaxed: {
    cardPaddingX: '1.75rem',
    cardPaddingY: '1.5rem',
    sectionGap: '1.625rem',
    proseLineHeight: '1.75',
    containerMax: '78rem',
  },
};

export const SURFACE_PRESETS: readonly SurfaceDefinition[] = [
  {
    id: 'crisp',
    label: '利落工程',
    description: '微圆角、克制边框与轻投影，保持现代技术博客的紧凑清晰感',
    config: {
      radius: 'sm',
      elevation: 'subtle',
      typography: 'sans-editorial',
      density: 'comfortable',
    },
  },
  {
    id: 'card-soft',
    label: '温润卡片',
    description: '较大圆角与柔和悬浮阴影，留白舒展，阅读气质温和友好',
    config: {
      radius: 'lg',
      elevation: 'floating',
      typography: 'sans-editorial',
      density: 'relaxed',
    },
  },
  {
    id: 'paper-editorial',
    label: '纸本刊物',
    description: '直角线条、零阴影纯平结构配衬线字体，还原长文刊物阅读手感',
    config: {
      radius: 'none',
      elevation: 'flat',
      typography: 'serif-editorial',
      density: 'relaxed',
    },
  },
  {
    id: 'glass-modern',
    label: '通透悬浮',
    description: '中等圆角搭配强毛玻璃层次与等宽标题，兼具设计感与极客气息',
    config: {
      radius: 'md',
      elevation: 'floating',
      typography: 'mono-technical',
      density: 'compact',
    },
  },
];

const SURFACE_INDEX = new Map<SurfaceId, SurfaceDefinition>(
  SURFACE_PRESETS.map((surface) => [surface.id, surface]),
);

export function getSurfacePresetById(id: string | undefined | null): SurfaceDefinition | undefined {
  if (!id) {
    return undefined;
  }
  return SURFACE_INDEX.get(id as SurfaceId);
}

export function getSurfaceCssVars(surface: SurfaceConfig): Record<string, string> {
  const radius = RADIUS_TOKEN_MAP[surface.radius];
  const elevation = ELEVATION_TOKEN_MAP[surface.elevation];
  const typography = TYPOGRAPHY_TOKEN_MAP[surface.typography];
  const density = DENSITY_TOKEN_MAP[surface.density];

  return {
    '--vb-radius-sm': radius.sm,
    '--vb-radius-md': radius.md,
    '--vb-radius-lg': radius.lg,
    '--vb-radius-pill': radius.pill,
    '--vb-shadow-sm': elevation.sm,
    '--vb-shadow-md': elevation.md,
    '--vb-shadow-card': elevation.card,
    '--vb-surface-blur': elevation.blur,
    '--vb-font-sans': SANS_STACK,
    '--vb-font-serif': SERIF_STACK,
    '--vb-font-mono': MONO_STACK,
    '--vb-font-body': typography.body,
    '--vb-font-heading': typography.heading,
    '--vb-space-card-x': density.cardPaddingX,
    '--vb-space-card-y': density.cardPaddingY,
    '--vb-space-section': density.sectionGap,
    '--vb-prose-line-height': density.proseLineHeight,
    '--vb-container-max': density.containerMax,
  };
}
