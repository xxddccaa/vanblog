import { useModel } from '@umijs/max';
import { useMemo } from 'react';
import { compileAdminStyleConfig } from '@vanblog/style-engine';

/**
 * Derives the Welcome palette from the resolved admin style bundle so preset or
 * palette changes re-render without depending on DOM variable timing.
 */
export const useWelcomeThemePalette = () => {
  const { initialState } = useModel('@@initialState');
  const theme = initialState?.theme;
  const navTheme = initialState?.settings?.navTheme;
  const adminThemeConfig = initialState?.adminThemeConfig;

  return useMemo(() => {
    const isDark =
      theme === 'dark' || String(navTheme || 'light').toLowerCase().includes('dark');
    const compiled = compileAdminStyleConfig(adminThemeConfig);
    const tokens = isDark ? compiled.darkTokens : compiled.lightTokens;
    const chartColors = {
      primary: [tokens.accent, tokens.accentHover],
      accent: [tokens.warning, tokens.danger],
      cyan: [tokens.info, tokens.accent],
      success: [tokens.success, tokens.info],
    };

    return {
      isDark,
      textPrimary: tokens.ink,
      textSecondary: tokens.inkSecondary,
      textTertiary: tokens.inkMuted,
      link: tokens.accent,
      progressTrail: tokens.accentSoft,
      chartLabel: tokens.inkSecondary,
      chartGrid: tokens.border,
      chartAreaBase: tokens.surface,
      statisticText: tokens.ink,
      badgeNeutralBg: tokens.surfaceSubtle,
      badgeNeutralText: tokens.inkMuted,
      roseLabel: '#ffffff',
      chartColors: {
        ...chartColors,
        series: [
          chartColors.primary[0],
          chartColors.primary[1],
          chartColors.accent[0],
          chartColors.accent[1],
          chartColors.cyan[0],
          chartColors.cyan[1],
          chartColors.success[0],
          chartColors.success[1],
        ],
      },
    };
  }, [theme, navTheme, adminThemeConfig]);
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