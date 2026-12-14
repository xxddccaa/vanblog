import { getRawContrastRatio, normalizeHexColor } from '../contrast.js';
import type {
  AdminCodeThemeDefinition,
  AdminCodeThemeId,
  AdminCodeThemeSyntaxTokens,
} from './types.js';

function parseHexChannels(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex) ?? '#000000';
  const num = Number.parseInt(clean.slice(1), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHexChannels(baseHex: string, targetHex: string, weight: number): string {
  const [r1, g1, b1] = parseHexChannels(baseHex);
  const [r2, g2, b2] = parseHexChannels(targetHex);
  const t = Math.min(1, Math.max(0, weight));
  const channels = [r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t];
  return `#${channels
    .map((c) => Math.min(255, Math.max(0, Math.round(c))).toString(16).padStart(2, '0'))
    .join('')}`;
}

function ensureSyntaxTokenContrast(
  tokenHex: string,
  backgroundHex: string,
  anchorInkHex: string,
  minRatio = 4.5,
): string {
  const pureFallback =
    getRawContrastRatio('#000000', backgroundHex) >= getRawContrastRatio('#ffffff', backgroundHex)
      ? '#000000'
      : '#ffffff';
  const effectiveAnchor =
    getRawContrastRatio(anchorInkHex, backgroundHex) >= minRatio ? anchorInkHex : pureFallback;
  const cleanToken = normalizeHexColor(tokenHex) ?? effectiveAnchor;
  if (getRawContrastRatio(cleanToken, backgroundHex) >= minRatio) {
    return cleanToken;
  }

  let low = 0;
  let high = 1;
  let best = effectiveAnchor;
  for (let i = 0; i < 12; i += 1) {
    const mid = (low + high) / 2;
    const candidate = mixHexChannels(cleanToken, effectiveAnchor, mid);
    if (getRawContrastRatio(candidate, backgroundHex) >= minRatio) {
      best = candidate;
      high = mid;
    } else {
      low = mid;
    }
  }
  return getRawContrastRatio(best, backgroundHex) >= minRatio ? best : pureFallback;
}

const DARK_SYNTAX_DEFAULTS: Omit<AdminCodeThemeSyntaxTokens, 'panelBg' | 'panelBorder' | 'headerBg'> =
  {
    bodyText: '#e2e8f0',
    mutedText: '#94a3b8',
    comment: '#7f8c9d',
    keyword: '#7dd3fc',
    string: '#86efac',
    number: '#fcd34d',
    title: '#c4b5fd',
    attr: '#fda4af',
    variable: '#fdba74',
    addition: '#86efac',
    deletion: '#fda4af',
    meta: '#5eead4',
  };

const LIGHT_SYNTAX_DEFAULTS: Omit<
  AdminCodeThemeSyntaxTokens,
  'panelBg' | 'panelBorder' | 'headerBg'
> = {
  bodyText: '#1f2937',
  mutedText: '#6b7280',
  comment: '#6e7781',
  keyword: '#cf222e',
  string: '#0a3069',
  number: '#0550ae',
  title: '#8250df',
  attr: '#953800',
  variable: '#953800',
  addition: '#116329',
  deletion: '#cf222e',
  meta: '#0e7490',
};

export const ADMIN_CODE_THEMES: readonly AdminCodeThemeDefinition[] = [
  {
    id: 'one-dark-pro',
    label: 'One Dark Pro',
    description: '高辨识度经典暗色语法配色，代码块与正文边界清晰。',
    light: {
      panelBg: '#282c34',
      panelBorder: '#3b4252',
      headerBg: '#21252b',
      bodyText: '#e5e9f0',
      mutedText: '#9aa4b6',
      comment: '#7f848e',
      keyword: '#c678dd',
      string: '#98c379',
      number: '#d19a66',
      title: '#61afef',
      attr: '#e06c75',
      variable: '#e5c07b',
      addition: '#98c379',
      deletion: '#e06c75',
      meta: '#56b6c2',
    },
    dark: {
      panelBg: '#1c2026',
      panelBorder: '#2e3440',
      headerBg: '#171a20',
      bodyText: '#e6ebf2',
      mutedText: '#93a0b4',
      comment: '#7f848e',
      keyword: '#c678dd',
      string: '#98c379',
      number: '#d19a66',
      title: '#61afef',
      attr: '#e06c75',
      variable: '#e5c07b',
      addition: '#98c379',
      deletion: '#e06c75',
      meta: '#56b6c2',
    },
  },
  {
    id: 'github-clean',
    label: 'GitHub Clean',
    description: '亮色跟随洁净浅灰底，暗色切至 GitHub Dark Dimmed，清爽克制。',
    light: {
      panelBg: '#f6f8fa',
      panelBorder: '#d8dee4',
      headerBg: '#eff2f5',
      ...LIGHT_SYNTAX_DEFAULTS,
    },
    dark: {
      panelBg: '#161b22',
      panelBorder: '#30363d',
      headerBg: '#12161c',
      bodyText: '#e6edf3',
      mutedText: '#8b949e',
      comment: '#8b949e',
      keyword: '#ff7b72',
      string: '#a5d6ff',
      number: '#79c0ff',
      title: '#d2a8ff',
      attr: '#79c0ff',
      variable: '#ffa657',
      addition: '#7ee787',
      deletion: '#ffa198',
      meta: '#7ee787',
    },
  },
  {
    id: 'nord-frost',
    label: 'Nord Frost',
    description: '北欧极夜石板蓝基底搭配冰青高亮，柔和低刺激。',
    light: {
      panelBg: '#2e3440',
      panelBorder: '#434c5e',
      headerBg: '#272c36',
      bodyText: '#eceff4',
      mutedText: '#a5b1c2',
      comment: '#8894a8',
      keyword: '#81a1c1',
      string: '#a3be8c',
      number: '#b48ead',
      title: '#88c0d0',
      attr: '#8fbcbb',
      variable: '#ebcb8b',
      addition: '#a3be8c',
      deletion: '#bf616a',
      meta: '#88c0d0',
    },
    dark: {
      panelBg: '#1c232d',
      panelBorder: '#2d3746',
      headerBg: '#171d25',
      bodyText: '#eceff4',
      mutedText: '#a3b1c2',
      comment: '#8190a4',
      keyword: '#81a1c1',
      string: '#a3be8c',
      number: '#b48ead',
      title: '#88c0d0',
      attr: '#8fbcbb',
      variable: '#ebcb8b',
      addition: '#a3be8c',
      deletion: '#e07a84',
      meta: '#88c0d0',
    },
  },
  {
    id: 'warm-ink',
    label: 'Warm Ink',
    description: '低对比暖灰炭底与柔金语句色，适合长时间阅读代码文档。',
    light: {
      panelBg: '#f6f2ea',
      panelBorder: '#dfd6c5',
      headerBg: '#eee7d9',
      bodyText: '#292219',
      mutedText: '#726554',
      comment: '#7d7160',
      keyword: '#9a3412',
      string: '#166534',
      number: '#9a4408',
      title: '#6d28d9',
      attr: '#b45309',
      variable: '#7c2d12',
      addition: '#15803d',
      deletion: '#b91c1c',
      meta: '#0f766e',
    },
    dark: {
      panelBg: '#1b1814',
      panelBorder: '#342e26',
      headerBg: '#161310',
      bodyText: '#ede6dc',
      mutedText: '#a89f92',
      comment: '#8b8173',
      keyword: '#f59e0b',
      string: '#86efac',
      number: '#fdba74',
      title: '#e9c46a',
      attr: '#fca5a5',
      variable: '#fde68a',
      addition: '#86efac',
      deletion: '#fca5a5',
      meta: '#5eead4',
    },
  },
  {
    id: 'catppuccin',
    label: 'Catppuccin',
    description: '亮色配 Latte 奶灰紫，暗色配 Mocha 丝绒薰衣草高亮，柔和顺眼。',
    light: {
      panelBg: '#eff1f5',
      panelBorder: '#ccd0da',
      headerBg: '#e6e9ef',
      bodyText: '#4c4f69',
      mutedText: '#6c6f85',
      comment: '#6c6f85',
      keyword: '#8839ef',
      string: '#2a7a1f',
      number: '#c85a00',
      title: '#1d4ed8',
      attr: '#d20f39',
      variable: '#b04d0a',
      addition: '#2a7a1f',
      deletion: '#d20f39',
      meta: '#17758a',
    },
    dark: {
      panelBg: '#1e1e2e',
      panelBorder: '#313244',
      headerBg: '#181825',
      bodyText: '#cdd6f4',
      mutedText: '#a6adc8',
      comment: '#8b92ad',
      keyword: '#cba6f7',
      string: '#a6e3a1',
      number: '#fab387',
      title: '#89b4fa',
      attr: '#f38ba8',
      variable: '#f9e2af',
      addition: '#a6e3a1',
      deletion: '#f38ba8',
      meta: '#94e2d5',
    },
  },
  {
    id: 'rose-pine',
    label: 'Rosé Pine',
    description: '晨雾米粉与暗夜紫檀低饱和语法高亮，文艺且耐看。',
    light: {
      panelBg: '#faf4ed',
      panelBorder: '#dfdad9',
      headerBg: '#f2e9e1',
      bodyText: '#393352',
      mutedText: '#686288',
      comment: '#797593',
      keyword: '#286983',
      string: '#a8385d',
      number: '#b4637a',
      title: '#565279',
      attr: '#904e23',
      variable: '#b4637a',
      addition: '#286983',
      deletion: '#b4324c',
      meta: '#6d5488',
    },
    dark: {
      panelBg: '#232136',
      panelBorder: '#393552',
      headerBg: '#1d1b2e',
      bodyText: '#e0def4',
      mutedText: '#9e99bd',
      comment: '#817c9c',
      keyword: '#3e8fb0',
      string: '#f6c177',
      number: '#c4a7e7',
      title: '#9ccfd8',
      attr: '#eb6f92',
      variable: '#ea9a97',
      addition: '#9ccfd8',
      deletion: '#eb6f92',
      meta: '#c4a7e7',
    },
  },
  {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    description: '冷雾蓝白与东京夜蓝双态代码主题，关键字层次分明。',
    light: {
      panelBg: '#e9ecf2',
      panelBorder: '#cfd6e4',
      headerBg: '#dfe4ed',
      bodyText: '#242d47',
      mutedText: '#5a6480',
      comment: '#646e8a',
      keyword: '#7847bd',
      string: '#3b6d16',
      number: '#965027',
      title: '#1b55bd',
      attr: '#b03052',
      variable: '#8c551c',
      addition: '#336b2c',
      deletion: '#b52f44',
      meta: '#0f6a7d',
    },
    dark: {
      panelBg: '#1a1b26',
      panelBorder: '#292e42',
      headerBg: '#16161e',
      bodyText: '#c0caf5',
      mutedText: '#9aa5ce',
      comment: '#7882a6',
      keyword: '#bb9af7',
      string: '#9ece6a',
      number: '#ff9e64',
      title: '#7aa2f7',
      attr: '#f7768e',
      variable: '#e0af68',
      addition: '#73daca',
      deletion: '#f7768e',
      meta: '#7dcfff',
    },
  },
  {
    id: 'solarized-craft',
    label: 'Solarized Craft',
    description: '经典 Solarized 暖羊皮纸与深海青墨基底，兼顾对比与抗疲劳。',
    light: {
      panelBg: '#fdf6e3',
      panelBorder: '#e2dac6',
      headerBg: '#eee8d5',
      bodyText: '#2c3d42',
      mutedText: '#586e75',
      comment: '#657b83',
      keyword: '#5b6f00',
      string: '#0e6f67',
      number: '#9c2d64',
      title: '#1b6091',
      attr: '#8c5300',
      variable: '#a63600',
      addition: '#5b6f00',
      deletion: '#b92623',
      meta: '#4f55a6',
    },
    dark: {
      panelBg: '#002b36',
      panelBorder: '#154452',
      headerBg: '#00232c',
      bodyText: '#dfe8e6',
      mutedText: '#93a1a1',
      comment: '#839496',
      keyword: '#859900',
      string: '#2aa198',
      number: '#d33682',
      title: '#5cb3f2',
      attr: '#cb8832',
      variable: '#e07d55',
      addition: '#859900',
      deletion: '#f87171',
      meta: '#9399e6',
    },
  },
];

export function getAdminCodeThemeById(id: string): AdminCodeThemeDefinition | undefined {
  return ADMIN_CODE_THEMES.find((item) => item.id === id);
}

export function getAdminCodeThemeIds(): AdminCodeThemeId[] {
  return ADMIN_CODE_THEMES.map((item) => item.id);
}

/**
 * Picks high-contrast syntax highlight tokens automatically for any code block
 * background color, including intermediate mid-tone surfaces.
 */
export function getAdaptiveSyntaxTokens(
  codeBgHex: string,
  codeInkHex?: string,
  codeBorderHex?: string,
): AdminCodeThemeSyntaxTokens {
  const cleanBg = normalizeHexColor(codeBgHex) ?? '#1e293b';
  const darkAnchor = getRawContrastRatio('#090d14', cleanBg) >= 4.5 ? '#090d14' : '#000000';
  const lightAnchor = getRawContrastRatio('#f8fafc', cleanBg) >= 4.5 ? '#f8fafc' : '#ffffff';
  const useDarkText =
    getRawContrastRatio(darkAnchor, cleanBg) >= getRawContrastRatio(lightAnchor, cleanBg);
  const anchorInk = useDarkText ? darkAnchor : lightAnchor;
  const baseSyntax = useDarkText ? LIGHT_SYNTAX_DEFAULTS : DARK_SYNTAX_DEFAULTS;
  const cleanInk = normalizeHexColor(codeInkHex);
  const cleanBorder = normalizeHexColor(codeBorderHex);
  const bodyCandidate = cleanInk ?? baseSyntax.bodyText;

  return {
    panelBg: cleanBg,
    panelBorder: cleanBorder ?? (useDarkText ? '#cbd5e1' : '#334155'),
    headerBg: mixHexChannels(cleanBg, useDarkText ? '#0f172a' : '#000000', 0.08),
    bodyText: ensureSyntaxTokenContrast(bodyCandidate, cleanBg, anchorInk, 4.5),
    mutedText: ensureSyntaxTokenContrast(baseSyntax.mutedText, cleanBg, anchorInk, 4.5),
    comment: ensureSyntaxTokenContrast(baseSyntax.comment, cleanBg, anchorInk, 4.5),
    keyword: ensureSyntaxTokenContrast(baseSyntax.keyword, cleanBg, anchorInk, 4.5),
    string: ensureSyntaxTokenContrast(baseSyntax.string, cleanBg, anchorInk, 4.5),
    number: ensureSyntaxTokenContrast(baseSyntax.number, cleanBg, anchorInk, 4.5),
    title: ensureSyntaxTokenContrast(baseSyntax.title, cleanBg, anchorInk, 4.5),
    attr: ensureSyntaxTokenContrast(baseSyntax.attr, cleanBg, anchorInk, 4.5),
    variable: ensureSyntaxTokenContrast(baseSyntax.variable, cleanBg, anchorInk, 4.5),
    addition: ensureSyntaxTokenContrast(baseSyntax.addition, cleanBg, anchorInk, 4.5),
    deletion: ensureSyntaxTokenContrast(baseSyntax.deletion, cleanBg, anchorInk, 4.5),
    meta: ensureSyntaxTokenContrast(baseSyntax.meta, cleanBg, anchorInk, 4.5),
  };
}
