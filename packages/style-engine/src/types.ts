export type StyleMode = 'light' | 'dark';

export type CorePaletteTokenKey =
  | 'bg'
  | 'surface'
  | 'surfaceMuted'
  | 'surfaceElevated'
  | 'ink'
  | 'inkSecondary'
  | 'inkMuted'
  | 'border'
  | 'borderStrong'
  | 'accent'
  | 'accentHover'
  | 'accentInk'
  | 'accentSoft'
  | 'selectionBg'
  | 'selectionInk'
  | 'headerBg'
  | 'headerBorder'
  | 'codeBg'
  | 'codeInk'
  | 'codeBorder'
  | 'inlineCodeBg'
  | 'inlineCodeInk'
  | 'quoteBg'
  | 'quoteBorder'
  | 'quoteInk'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info';

export type ProsePaletteTokenKey =
  | 'mdHeading1'
  | 'mdHeading2'
  | 'mdHeading3'
  | 'mdHeading4'
  | 'mdHeading5'
  | 'mdHeading6'
  | 'mdStrong'
  | 'mdEmphasis'
  | 'mdListMarker';

export type PaletteTokenKey = CorePaletteTokenKey | ProsePaletteTokenKey;

export type CorePaletteTokens = Record<CorePaletteTokenKey, string>;

export type ProsePaletteTokens = Record<ProsePaletteTokenKey, string>;

export type PaletteTokens = Record<PaletteTokenKey, string>;

export type PaletteTokenOverrides = Partial<Record<PaletteTokenKey, string>>;

export interface PaletteDefinition {
  id: string;
  mode: StyleMode;
  label: string;
  englishLabel: string;
  description: string;
  swatches: [string, string, string, string];
  tokens: PaletteTokens;
  proseTokens?: Partial<ProsePaletteTokens>;
}

export type SurfaceId = 'crisp' | 'card-soft' | 'paper-editorial' | 'glass-modern';

export type SurfaceRadius = 'none' | 'sm' | 'md' | 'lg';

export type SurfaceElevation = 'flat' | 'subtle' | 'floating';

export type SurfaceTypography = 'sans-editorial' | 'serif-editorial' | 'mono-technical';

export type SurfaceDensity = 'compact' | 'comfortable' | 'relaxed';

export interface SurfaceConfig {
  radius: SurfaceRadius;
  elevation: SurfaceElevation;
  typography: SurfaceTypography;
  density: SurfaceDensity;
}

export interface SurfaceDefinition {
  id: SurfaceId;
  label: string;
  description: string;
  config: SurfaceConfig;
}

export type HomeLayoutMode = 'classic-sidebar' | 'minimal-list' | 'magazine-grid';

export type PostLayoutMode = 'with-toc' | 'focus';

export type NavbarStyleMode = 'sticky-blur' | 'solid' | 'minimal';

export interface LayoutConfig {
  home: HomeLayoutMode;
  post: PostLayoutMode;
  navbar: NavbarStyleMode;
}

export interface LayoutOption<T extends string> {
  id: T;
  label: string;
  description: string;
}

export type VisitorSwitchMode = 'light-dark' | 'presets' | 'locked';

export interface CustomPaletteOverrides {
  light?: PaletteTokenOverrides;
  dark?: PaletteTokenOverrides;
}

export interface StyleConfigV1 {
  version: 1;
  presetId: string;
  defaultMode: StyleMode;
  visitorSwitch: VisitorSwitchMode;
  lightPaletteId: string;
  darkPaletteId: string;
  surfaceId: SurfaceId;
  surface: SurfaceConfig;
  layout: LayoutConfig;
  customTokens?: CustomPaletteOverrides;
}

export interface StylePresetDefinition {
  id: string;
  label: string;
  description: string;
  config: StyleConfigV1;
}

export interface ContrastCheckItem {
  id: string;
  label: string;
  foreground: string;
  background: string;
  ratio: number;
  minRatio: number;
  pass: boolean;
}

export interface ContrastAuditResult {
  mode: StyleMode;
  pass: boolean;
  skipped?: boolean;
  minRatioObserved: number;
  checks: ContrastCheckItem[];
}

export interface CompiledStyleBundle {
  config: StyleConfigV1;
  lightPalette: PaletteDefinition;
  darkPalette: PaletteDefinition;
  lightTokens: PaletteTokens;
  darkTokens: PaletteTokens;
  lightVars: Record<string, string>;
  darkVars: Record<string, string>;
  surfaceVars: Record<string, string>;
  rootDataAttributes: Record<string, string>;
  cssText: string;
  contrastAudit: {
    light: ContrastAuditResult;
    dark: ContrastAuditResult;
  };
}

export type StrictValidationResult =
  | { valid: true; config: StyleConfigV1 }
  | { valid: false; errors: string[] };
