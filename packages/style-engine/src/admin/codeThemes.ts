import { getRelativeLuminance, normalizeHexColor } from '../contrast.js';
import type {
  AdminCodeThemeDefinition,
  AdminCodeThemeId,
  AdminCodeThemeSyntaxTokens,
} from './types.js';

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
];

export function getAdminCodeThemeById(id: string): AdminCodeThemeDefinition | undefined {
  return ADMIN_CODE_THEMES.find((item) => item.id === id);
}

export function getAdminCodeThemeIds(): AdminCodeThemeId[] {
  return ADMIN_CODE_THEMES.map((item) => item.id);
}

/**
 * Picks high-contrast syntax highlight tokens automatically for any code block
 * background color, preventing low-contrast pastel tokens on light panels.
 */
export function getAdaptiveSyntaxTokens(
  codeBgHex: string,
  codeInkHex?: string,
  codeBorderHex?: string,
): AdminCodeThemeSyntaxTokens {
  const cleanBg = normalizeHexColor(codeBgHex) ?? '#1e293b';
  const isLightPanel = getRelativeLuminance(cleanBg) > 0.35;
  const cleanInk = normalizeHexColor(codeInkHex);
  const cleanBorder = normalizeHexColor(codeBorderHex);

  if (isLightPanel) {
    return {
      panelBg: cleanBg,
      panelBorder: cleanBorder ?? '#d8dee4',
      headerBg: '#eef2f6',
      ...LIGHT_SYNTAX_DEFAULTS,
      bodyText: cleanInk ?? LIGHT_SYNTAX_DEFAULTS.bodyText,
    };
  }

  return {
    panelBg: cleanBg,
    panelBorder: cleanBorder ?? '#334155',
    headerBg: '#141a24',
    ...DARK_SYNTAX_DEFAULTS,
    bodyText: cleanInk ?? DARK_SYNTAX_DEFAULTS.bodyText,
  };
}
