import { STYLE_PRESETS, compileStyleConfig, getStylePresetById } from '@vanblog/style-engine';
import type { PresetBootBundle } from './themeBoot';

export const VISITOR_PRESET_BUNDLE_STORAGE_KEY = 'vb_visitor_preset_bundle_v1';

let cachedPresetBootBundles: Record<string, PresetBootBundle> | null = null;

export function buildSinglePresetBootBundle(presetId: string): PresetBootBundle | null {
  const preset = getStylePresetById(presetId);
  if (!preset) {
    return null;
  }
  const compiled = compileStyleConfig(preset.config, { skipContrastAudit: true });
  return {
    presetId: preset.id,
    cssText: compiled.cssText,
    attrs: compiled.rootDataAttributes,
    lightBg: compiled.lightTokens.bg,
    darkBg: compiled.darkTokens.bg,
    defaultMode: compiled.config.defaultMode,
  };
}

export function buildPresetBootBundles(): Record<string, PresetBootBundle> {
  if (cachedPresetBootBundles) {
    return cachedPresetBootBundles;
  }
  const bundles: Record<string, PresetBootBundle> = {};
  for (const preset of STYLE_PRESETS) {
    const compiled = compileStyleConfig(preset.config, { skipContrastAudit: true });
    bundles[preset.id] = {
      presetId: preset.id,
      cssText: compiled.cssText,
      attrs: compiled.rootDataAttributes,
      lightBg: compiled.lightTokens.bg,
      darkBg: compiled.darkTokens.bg,
      defaultMode: compiled.config.defaultMode,
    };
  }
  cachedPresetBootBundles = bundles;
  return bundles;
}
