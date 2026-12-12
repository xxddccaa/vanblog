"use client";

import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  STYLE_PRESETS,
  compileStyleConfig,
  getPaletteById,
  getStylePresetById,
  type StyleConfigV1,
  type StyleMode,
} from "@vanblog/style-engine";
import {
  applyCompiledStyleToDocument,
  useStyleConfig,
  VISITOR_PRESET_STORAGE_KEY,
} from "../../utils/styleContext";
import { getTheme } from "../../utils/theme";
import type { ThemePreference } from "../../utils/themeBoot";
import { ThemeContext } from "../../utils/themeContext";

export { VISITOR_PRESET_STORAGE_KEY };

export default function StylePresetSwitcher(props: {
  siteStyleConfig?: StyleConfigV1;
  defaultTheme: ThemePreference;
}) {
  const styleContext = useStyleConfig();
  const effectiveSiteConfig = styleContext
    ? styleContext.siteStyleConfig
    : props.siteStyleConfig;
  const visitorSwitch = effectiveSiteConfig?.visitorSwitch;
  const sitePresetId = effectiveSiteConfig?.presetId || "observatory";
  const [open, setOpen] = useState(false);
  const [standalonePresetId, setStandalonePresetId] = useState<string>(sitePresetId);
  const activePresetId = styleContext
    ? (styleContext.activeVisitorPresetId || styleContext.siteStyleConfig.presetId)
    : standalonePresetId;
  const { setTheme } = useContext(ThemeContext);
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (visitorSwitch !== "presets" || typeof window === "undefined") {
      return;
    }
    try {
      if (styleContext) {
        if (!styleContext.activeVisitorPresetId) {
          return;
        }
        const storedTheme = window.localStorage.getItem("theme");
        const mode: StyleMode =
          storedTheme === "light" || storedTheme === "dark"
            ? storedTheme
            : styleContext.effectiveStyleConfig.defaultMode;
        setTheme(getTheme(mode));
        return;
      }
      const savedPresetId = window.localStorage.getItem(VISITOR_PRESET_STORAGE_KEY);
      if (!savedPresetId) {
        setStandalonePresetId(sitePresetId);
        return;
      }
      const preset = getStylePresetById(savedPresetId);
      if (!preset) {
        return;
      }
      const storedTheme = window.localStorage.getItem("theme");
      const mode: StyleMode =
        storedTheme === "light" || storedTheme === "dark"
          ? storedTheme
          : preset.config.defaultMode;
      setStandalonePresetId(preset.id);
      applyCompiledStyleToDocument(preset.config, mode);
      setTheme(getTheme(mode));
    } catch {
      // Ignore storage access failures in restricted environments.
    }
  }, [setTheme, sitePresetId, styleContext, visitorSwitch]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  if (visitorSwitch !== "presets") {
    return null;
  }

  const handleSelectPreset = (presetId: string) => {
    if (styleContext) {
      const nextMode = styleContext.selectVisitorPreset(presetId);
      setTheme(getTheme(nextMode));
      setOpen(false);
      return;
    }
    const preset = getStylePresetById(presetId);
    if (!preset) {
      return;
    }
    const nextMode = preset.config.defaultMode;
    try {
      window.localStorage.setItem(VISITOR_PRESET_STORAGE_KEY, preset.id);
      window.localStorage.setItem("theme", nextMode);
      document.cookie = `theme=${nextMode}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // Ignore storage write errors.
    }
    applyCompiledStyleToDocument(preset.config, nextMode);
    setTheme(getTheme(nextMode));
    setStandalonePresetId(preset.id);
    setOpen(false);
  };

  const handleReset = () => {
    if (styleContext) {
      const nextMode = styleContext.resetVisitorPreset();
      setTheme(getTheme(nextMode));
      setOpen(false);
      return;
    }
    const fallbackConfig = props.siteStyleConfig || compileStyleConfig().config;
    const nextMode = fallbackConfig.defaultMode || props.defaultTheme;
    try {
      window.localStorage.removeItem(VISITOR_PRESET_STORAGE_KEY);
      window.localStorage.setItem("theme", nextMode);
      document.cookie = `theme=${nextMode}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // Ignore storage write errors.
    }
    applyCompiledStyleToDocument(fallbackConfig, nextMode);
    setTheme(getTheme(nextMode));
    setStandalonePresetId(fallbackConfig.presetId);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative flex items-center mr-1 sm:mr-2">
      <button
        type="button"
        aria-label="切换网站风格"
        aria-expanded={open}
        aria-haspopup="listbox"
        title="切换网站风格预设"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center justify-center rounded-vb-sm px-2 py-1 text-xs font-medium text-vb-ink-secondary transition-colors hover:bg-vb-surface-muted hover:text-vb-ink"
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
          <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
          <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
          <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
          <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
        </svg>
        <span className="ml-1 hidden sm:inline">风格</span>
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label="网站风格预设列表"
          className="absolute right-0 top-full z-[110] mt-2 w-72 rounded-vb-md border border-vb-border bg-vb-surface-elevated p-2 shadow-vb-md"
        >
          <div className="mb-1.5 flex items-center justify-between px-2 py-1 text-xs text-vb-ink-muted">
            <span>访客视觉预设</span>
            <button
              type="button"
              onClick={handleReset}
              className="text-vb-accent transition-colors hover:text-vb-accent-hover"
            >
              恢复站点默认
            </button>
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {STYLE_PRESETS.map((preset) => {
              const palette = getPaletteById(
                preset.config.defaultMode === "dark"
                  ? preset.config.darkPaletteId
                  : preset.config.lightPaletteId,
              );
              const isSelected = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelectPreset(preset.id)}
                  className={`flex w-full items-start gap-2.5 rounded-vb-sm px-2.5 py-2 text-left transition-colors ${
                    isSelected
                      ? "bg-vb-accent-soft text-vb-accent"
                      : "text-vb-ink hover:bg-vb-surface-muted"
                  }`}
                >
                  <span className="mt-1 flex shrink-0 items-center gap-0.5">
                    {(palette?.swatches || ["#ffffff", "#f1f5f9", "#0f172a", "#0369a1"])
                      .slice(0, 4)
                      .map((swatch, idx) => (
                        <span
                          key={`${preset.id}-sw-${idx}`}
                          className="inline-block h-2.5 w-2.5 rounded-full border border-vb-border-strong"
                          style={{ backgroundColor: swatch }}
                        />
                      ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold">
                      {preset.label}
                    </span>
                    <span className="block truncate text-[11px] text-vb-ink-muted">
                      {preset.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
