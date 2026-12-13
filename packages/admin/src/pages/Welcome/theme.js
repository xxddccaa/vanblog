import { useModel } from '@umijs/max';
import { useMemo } from 'react';

// Read the live admin style-engine variables so Welcome follows whichever preset is active.
const readCssVar = (name, fallback) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return fallback;
  }
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
};

/**
 * Chart colors are declared as getters so every render resolves them against the
 * currently applied admin theme instead of freezing the palette at module load.
 */
export const WELCOME_CHART_COLORS = {
  get primary() {
    return [
      readCssVar('--admin-accent', '#0b66d4'),
      readCssVar('--admin-accent-hover', '#0956b5'),
    ];
  },
  get accent() {
    return [
      readCssVar('--admin-status-warning', '#b45309'),
      readCssVar('--admin-status-danger', '#dc2626'),
    ];
  },
  get cyan() {
    return [
      readCssVar('--admin-status-info', '#0e7490'),
      readCssVar('--admin-accent', '#0b66d4'),
    ];
  },
  get success() {
    return [
      readCssVar('--admin-status-success', '#15803d'),
      readCssVar('--admin-status-info', '#0e7490'),
    ];
  },
};

export const useWelcomeThemePalette = () => {
  const { initialState } = useModel('@@initialState');

  return useMemo(() => {
    const navTheme = initialState?.settings?.navTheme || 'light';
    const isDark = initialState?.theme === 'dark' || navTheme.toLowerCase().includes('dark');
    const darkFallback = {
      textPrimary: '#f1f5f9',
      textSecondary: '#b8c2d0',
      textTertiary: '#8e9aab',
      chartGrid: 'rgba(148, 163, 184, 0.18)',
      areaBase: '#1a1e24',
      neutralBg: 'rgba(148, 163, 184, 0.16)',
    };
    const lightFallback = {
      textPrimary: '#141923',
      textSecondary: '#4b5565',
      textTertiary: '#687385',
      chartGrid: 'rgba(15, 23, 42, 0.08)',
      areaBase: '#ffffff',
      neutralBg: 'rgba(15, 23, 42, 0.08)',
    };
    const fallback = isDark ? darkFallback : lightFallback;

    return {
      isDark,
      textPrimary: readCssVar('--admin-ink', fallback.textPrimary),
      textSecondary: readCssVar('--admin-ink-secondary', fallback.textSecondary),
      textTertiary: readCssVar('--admin-ink-muted', fallback.textTertiary),
      link: readCssVar('--admin-accent', '#0b66d4'),
      progressTrail: readCssVar('--admin-primary-soft-bg', fallback.neutralBg),
      chartLabel: readCssVar('--admin-ink-secondary', fallback.textSecondary),
      chartGrid: readCssVar('--admin-border', fallback.chartGrid),
      chartAreaBase: readCssVar('--admin-surface-bg', fallback.areaBase),
      statisticText: readCssVar('--admin-ink', fallback.textPrimary),
      badgeNeutralBg: readCssVar('--admin-surface-bg-subtle', fallback.neutralBg),
      badgeNeutralText: readCssVar('--admin-ink-muted', fallback.textTertiary),
      roseLabel: '#ffffff',
    };
  }, [initialState?.theme, initialState?.settings?.navTheme]);
};

export const getWelcomeAreaFill = (startColor, endColor, palette) =>
  `l(270) 0:${palette.chartAreaBase} 0.5:${startColor} 1:${endColor}`;

export const getWelcomeAxisStyle = (palette, withGrid = false) => ({
  label: {
    style: {
      fill: palette.chartLabel,
      fontSize: 12,
    },
  },
  line: {
    style: {
      stroke: palette.chartGrid,
    },
  },
  tickLine: {
    style: {
      stroke: palette.chartGrid,
    },
  },
  grid: withGrid
    ? {
        line: {
          style: {
            stroke: palette.chartGrid,
            lineDash: [4, 4],
          },
        },
      }
    : undefined,
});

export const getWelcomeLegendStyle = (palette, extra = {}) => ({
  itemName: {
    style: {
      fill: palette.textSecondary,
    },
  },
  itemValue: {
    style: {
      fill: palette.textTertiary,
    },
  },
  ...extra,
});
