'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  DEFAULT_STYLE_CONFIG,
  compileStyleConfig,
  getStylePresetById,
  normalizeStyleConfig,
  type StyleConfigV1,
  type StyleMode,
} from '@vanblog/style-engine';
import { applyTheme } from './theme';
import { VISITOR_PRESET_BUNDLE_STORAGE_KEY } from './presetBootBundles';

export const VISITOR_PRESET_STORAGE_KEY = 'vb_visitor_preset';

export interface StyleConfigContextValue {
  preview?: boolean;
  previewPathname?: string;
  siteStyleConfig: StyleConfigV1;
  activeVisitorPresetId: string | null;
  effectiveStyleConfig: StyleConfigV1;
  selectVisitorPreset: (presetId: string) => StyleMode;
  resetVisitorPreset: () => StyleMode;
}

export const StyleConfigContext = createContext<StyleConfigContextValue | null>(null);

export function applyCompiledStyleToDocument(
  config: StyleConfigV1,
  targetMode: StyleMode,
  persistPresetId?: string | null,
) {
  if (typeof document === 'undefined') {
    return;
  }
  const compiled = compileStyleConfig(config, { skipContrastAudit: true });
  let styleEl = document.getElementById('vanblog-style-tokens') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'vanblog-style-tokens';
    (document.head || document.documentElement).appendChild(styleEl);
  }
  if (styleEl.textContent !== compiled.cssText) {
    styleEl.textContent = compiled.cssText;
  }
  const root = document.documentElement;
  for (const [attr, value] of Object.entries(compiled.rootDataAttributes)) {
    root.setAttribute(attr, value);
  }
  if (persistPresetId) {
    // Cache the single active preset bundle so the inline bootstrap script applies it
    // before first paint without shipping all 19 presets in every SSR HTML <head>.
    try {
      window.localStorage.setItem(
        VISITOR_PRESET_BUNDLE_STORAGE_KEY,
        JSON.stringify({
          presetId: persistPresetId,
          cssText: compiled.cssText,
          attrs: compiled.rootDataAttributes,
          lightBg: compiled.lightTokens.bg,
          darkBg: compiled.darkTokens.bg,
          defaultMode: compiled.config.defaultMode,
        }),
      );
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
  applyTheme(targetMode, 'preset-switch', true);
}

export function StyleConfigProvider({
  siteStyleConfig,
  preview = false,
  previewPathname,
  children,
}: {
  preview?: boolean;
  previewPathname?: string;
  siteStyleConfig?: StyleConfigV1;
  children?: React.ReactNode;
}) {
  const normalizedSiteConfig = useMemo(
    () => normalizeStyleConfig(siteStyleConfig),
    [siteStyleConfig],
  );
  // Defer reading localStorage until after first render to keep SSR hydration deterministic.
  const [activeVisitorPresetId, setActiveVisitorPresetId] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (preview || normalizedSiteConfig.visitorSwitch !== 'presets' || typeof window === 'undefined') {
      setActiveVisitorPresetId(null);
      return;
    }
    try {
      const savedPresetId = window.localStorage.getItem(VISITOR_PRESET_STORAGE_KEY);
      if (!savedPresetId) {
        setActiveVisitorPresetId(null);
        return;
      }
      const preset = getStylePresetById(savedPresetId);
      if (!preset) {
        window.localStorage.removeItem(VISITOR_PRESET_BUNDLE_STORAGE_KEY);
        setActiveVisitorPresetId(null);
        return;
      }
      const storedTheme = window.localStorage.getItem('theme');
      const targetMode: StyleMode =
        storedTheme === 'light' || storedTheme === 'dark'
          ? storedTheme
          : preset.config.defaultMode;
      setActiveVisitorPresetId(preset.id);
      applyCompiledStyleToDocument(preset.config, targetMode, preset.id);
    } catch {
      // Ignore storage access failures in restricted environments.
    }
  }, [normalizedSiteConfig.visitorSwitch, preview]);

  const effectiveStyleConfig = useMemo<StyleConfigV1>(() => {
    if (normalizedSiteConfig.visitorSwitch === 'presets' && activeVisitorPresetId) {
      const activePreset = getStylePresetById(activeVisitorPresetId);
      if (activePreset) {
        // Preserve owner visitorSwitch policy so switching presets does not hide the preset switcher.
        return {
          ...activePreset.config,
          visitorSwitch: normalizedSiteConfig.visitorSwitch,
        };
      }
    }
    return normalizedSiteConfig;
  }, [activeVisitorPresetId, normalizedSiteConfig]);

  const selectVisitorPreset = useCallback(
    (presetId: string): StyleMode => {
      const preset = getStylePresetById(presetId);
      if (preview || !preset) {
        return normalizedSiteConfig.defaultMode;
      }
      const nextMode = preset.config.defaultMode;
      try {
        window.localStorage.setItem(VISITOR_PRESET_STORAGE_KEY, preset.id);
        window.localStorage.setItem('theme', nextMode);
        document.cookie = `theme=${nextMode}; path=/; max-age=31536000; samesite=lax`;
      } catch {
        // Ignore storage write errors.
      }
      applyCompiledStyleToDocument(preset.config, nextMode, preset.id);
      setActiveVisitorPresetId(preset.id);
      return nextMode;
    },
    [normalizedSiteConfig.defaultMode, preview],
  );

  const resetVisitorPreset = useCallback((): StyleMode => {
    const nextMode = normalizedSiteConfig.defaultMode;
    if (preview) return nextMode;
    try {
      window.localStorage.removeItem(VISITOR_PRESET_STORAGE_KEY);
      window.localStorage.removeItem(VISITOR_PRESET_BUNDLE_STORAGE_KEY);
      window.localStorage.setItem('theme', nextMode);
      document.cookie = `theme=${nextMode}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // Ignore storage write errors.
    }
    applyCompiledStyleToDocument(normalizedSiteConfig, nextMode);
    setActiveVisitorPresetId(null);
    return nextMode;
  }, [normalizedSiteConfig, preview]);

  const contextValue = useMemo<StyleConfigContextValue>(
    () => ({
      preview,
      previewPathname: preview ? previewPathname : undefined,
      siteStyleConfig: normalizedSiteConfig,
      activeVisitorPresetId,
      effectiveStyleConfig,
      selectVisitorPreset,
      resetVisitorPreset,
    }),
    [
      preview,
      previewPathname,
      activeVisitorPresetId,
      effectiveStyleConfig,
      normalizedSiteConfig,
      resetVisitorPreset,
      selectVisitorPreset,
    ],
  );

  return (
    <StyleConfigContext.Provider value={contextValue}>
      {children}
    </StyleConfigContext.Provider>
  );
}

export function useStyleConfig(): StyleConfigContextValue | null {
  return useContext(StyleConfigContext);
}

export function useEffectiveStyleConfig(fallback?: StyleConfigV1): StyleConfigV1 {
  const ctx = useContext(StyleConfigContext);
  if (ctx && ctx.activeVisitorPresetId !== null) {
    return ctx.effectiveStyleConfig;
  }
  return fallback || ctx?.siteStyleConfig || DEFAULT_STYLE_CONFIG;
}
