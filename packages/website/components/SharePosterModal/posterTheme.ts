import type {
  StyleConfigV1,
  SurfaceElevation,
  SurfaceId,
  SurfaceTypography,
} from '@vanblog/style-engine';
import {
  buildShareThemeFromStyleConfig,
  normalizeColorToHex,
  parsePxValue,
  resolveContrastSafeColor,
  resolveQrColors,
  resolveSurfaceMotif,
  resolveTargetMode,
  type PosterModeOverride,
  type PosterThemeMode,
  type ResolvedShareTheme,
  type SharePalette,
} from '../../utils/shareTheme';

const VALID_SURFACE_IDS = new Set<SurfaceId>([
  'crisp',
  'card-soft',
  'paper-editorial',
  'glass-modern',
]);

const VALID_TYPOGRAPHY = new Set<SurfaceTypography>([
  'sans-editorial',
  'serif-editorial',
  'mono-technical',
]);

const VALID_ELEVATIONS = new Set<SurfaceElevation>(['flat', 'subtle', 'floating']);

function pickColor(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  return normalizeColorToHex(styles.getPropertyValue(name)) ?? fallback;
}

function readCustomBodyFont(fallback: string): string {
  if (typeof document === 'undefined' || !document.body) {
    return fallback;
  }
  const bodyFont = window.getComputedStyle(document.body).fontFamily.trim();
  return bodyFont || fallback;
}

export function readLivePosterTheme(
  effectiveStyleConfig: StyleConfigV1 | undefined,
  activeMode: PosterThemeMode,
  modeOverride: PosterModeOverride = 'auto',
): ResolvedShareTheme {
  const targetMode = resolveTargetMode(modeOverride, activeMode);
  const compiled = buildShareThemeFromStyleConfig(effectiveStyleConfig, modeOverride, activeMode);

  if (typeof window === 'undefined' || !document.documentElement) {
    return compiled;
  }

  const root = document.documentElement;
  const styles = window.getComputedStyle(root);
  const domMode: PosterThemeMode = root.classList.contains('dark') ? 'dark' : 'light';
  const rawSurface = root.getAttribute('data-vb-surface') as SurfaceId | null;
  const rawTypography = root.getAttribute('data-vb-typography') as SurfaceTypography | null;
  const rawElevation = root.getAttribute('data-vb-elevation') as SurfaceElevation | null;

  const surfaceId =
    rawSurface && VALID_SURFACE_IDS.has(rawSurface) ? rawSurface : compiled.surfaceId;
  const typography =
    rawTypography && VALID_TYPOGRAPHY.has(rawTypography) ? rawTypography : compiled.typography;
  const elevation =
    rawElevation && VALID_ELEVATIONS.has(rawElevation) ? rawElevation : compiled.elevation;

  const bodyFontFallback = compiled.fonts.body;
  const cssHeading = styles.getPropertyValue('--vb-font-heading').trim();
  const cssBody = styles.getPropertyValue('--vb-font-body').trim();
  const cssMono = styles.getPropertyValue('--vb-font-mono').trim();

  const resolvedFonts = {
    heading: cssHeading || compiled.fonts.heading,
    body: cssBody || readCustomBodyFont(bodyFontFallback),
    mono: cssMono || compiled.fonts.mono,
  };

  const resolvedRadius = {
    sm: parsePxValue(styles.getPropertyValue('--vb-radius-sm'), compiled.radius.sm),
    md: parsePxValue(styles.getPropertyValue('--vb-radius-md'), compiled.radius.md),
    lg: parsePxValue(styles.getPropertyValue('--vb-radius-lg'), compiled.radius.lg),
    pill: parsePxValue(styles.getPropertyValue('--vb-radius-pill'), compiled.radius.pill),
  };

  // When the target polarity differs from the live DOM polarity (either forced
  // override or a transient switch frame), keep the compiled target palette
  // while still reflecting live surface, radius, and fonts.
  if (targetMode !== domMode) {
    return {
      ...compiled,
      surfaceId,
      typography,
      elevation,
      motif: resolveSurfaceMotif(surfaceId),
      radius: resolvedRadius,
      fonts: resolvedFonts,
    };
  }

  const base = compiled.palette;
  const palette: SharePalette = {
    bg: pickColor(styles, '--vb-color-bg', base.bg),
    surface: pickColor(styles, '--vb-color-surface', base.surface),
    surfaceMuted: pickColor(styles, '--vb-color-surface-muted', base.surfaceMuted),
    surfaceElevated: pickColor(styles, '--vb-color-surface-elevated', base.surfaceElevated),
    ink: pickColor(styles, '--vb-color-ink', base.ink),
    inkSecondary: pickColor(styles, '--vb-color-ink-secondary', base.inkSecondary),
    inkMuted: pickColor(styles, '--vb-color-ink-muted', base.inkMuted),
    border: pickColor(styles, '--vb-color-border', base.border),
    borderStrong: pickColor(styles, '--vb-color-border-strong', base.borderStrong),
    accent: pickColor(styles, '--vb-color-accent', base.accent),
    accentHover: pickColor(styles, '--vb-color-accent-hover', base.accentHover),
    accentInk: base.accentInk,
    accentSoft: pickColor(styles, '--vb-color-accent-soft', base.accentSoft),
    quoteBg: pickColor(styles, '--vb-color-quote-bg', base.quoteBg),
    quoteBorder: pickColor(styles, '--vb-color-quote-border', base.quoteBorder),
    quoteInk: pickColor(styles, '--vb-color-quote-ink', base.quoteInk),
    codeBg: pickColor(styles, '--vb-color-code-bg', base.codeBg),
    codeInk: pickColor(styles, '--vb-color-code-ink', base.codeInk),
  };

  palette.accentInk = resolveContrastSafeColor(
    pickColor(styles, '--vb-color-accent-ink', base.accentInk),
    palette.accent,
    4.5,
  );

  return {
    mode: targetMode,
    presetId: root.getAttribute('data-vb-preset') || compiled.presetId,
    surfaceId,
    typography,
    elevation,
    motif: resolveSurfaceMotif(surfaceId),
    radius: resolvedRadius,
    palette,
    qr: resolveQrColors(palette, targetMode),
    fonts: resolvedFonts,
  };
}

export async function waitForPosterFonts(timeoutMs = 1200): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.ready) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    document.fonts.ready.then(
      () => {
        window.clearTimeout(timer);
        done();
      },
      () => {
        window.clearTimeout(timer);
        done();
      },
    );
  });
}

export function observePosterThemeChanges(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof MutationObserver !== 'function') {
    return () => {};
  }

  let rafId: number | null = null;
  let observedStyleEl: Element | null = null;

  const schedule = () => {
    if (rafId !== null) {
      return;
    }
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      onChange();
    });
  };

  const attachStyleObserver = (observer: MutationObserver) => {
    const currentStyleEl = document.getElementById('vanblog-style-tokens');
    if (currentStyleEl && currentStyleEl !== observedStyleEl) {
      observedStyleEl = currentStyleEl;
      observer.observe(currentStyleEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
  };

  const observer = new MutationObserver(() => {
    attachStyleObserver(observer);
    schedule();
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        'class',
        'style',
        'data-theme',
        'data-vb-preset',
        'data-vb-surface',
        'data-vb-typography',
        'data-vb-radius',
        'data-vb-elevation',
      ],
    });
  }
  if (document.head) {
    observer.observe(document.head, { childList: true });
  }
  attachStyleObserver(observer);

  return () => {
    observer.disconnect();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}
