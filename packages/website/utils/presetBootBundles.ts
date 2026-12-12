import { STYLE_PRESETS, compileStyleConfig } from '@vanblog/style-engine';
import type { PresetBootBundle } from './themeBoot';

export function buildPresetBootBundles(): Record<string, PresetBootBundle> {
  const bundles: Record<string, PresetBootBundle> = {};
  for (const preset of STYLE_PRESETS) {
    const compiled = compileStyleConfig(preset.config);
    bundles[preset.id] = {
      cssText: compiled.cssText,
      attrs: compiled.rootDataAttributes,
      lightBg: compiled.lightTokens.bg,
      darkBg: compiled.darkTokens.bg,
      defaultMode: compiled.config.defaultMode,
    };
  }
  return bundles;
}
