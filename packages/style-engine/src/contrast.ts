import type {
  ContrastAuditResult,
  ContrastCheckItem,
  PaletteTokens,
  StyleMode,
} from './types.js';

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Validates that a value is a strict #RGB or #RRGGBB hex color string so
 * arbitrary CSS payloads (e.g. url(), expression(), semicolons) are rejected.
 */
export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

/**
 * Expands #RGB shorthand and normalizes valid hex strings to lowercase #rrggbb.
 */
export function normalizeHexColor(value: unknown): string | null {
  if (!isValidHexColor(value)) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length === 4) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return trimmed;
}

function parseHexChannels(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex);
  if (!normalized) {
    throw new Error(`Invalid hex color: ${String(hex)}`);
  }
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
}

/**
 * Formats a hex color as space-separated RGB channels (`r g b`) for
 * modern CSS `rgb(var(--token-rgb) / alpha)` transparency composition.
 */
export function hexToRgbTriplet(hex: string): string {
  const [r, g, b] = parseHexChannels(hex);
  return `${r} ${g} ${b}`;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Computes WCAG 2.1 relative luminance in the range [0, 1].
 */
export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexChannels(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Computes WCAG 2.1 contrast ratio in the range [1, 21].
 */
export function getRawContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = getRelativeLuminance(foregroundHex);
  const l2 = getRelativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getContrastRatio(foregroundHex: string, backgroundHex: string): number {
  return Math.round(getRawContrastRatio(foregroundHex, backgroundHex) * 100) / 100;
}

const CONTRAST_AUDIT_PAIRS: ReadonlyArray<{
  id: string;
  label: string;
  fgKey: keyof PaletteTokens;
  bgKey: keyof PaletteTokens;
  minRatio: number;
}> = [
  { id: 'ink-on-bg', label: 'Primary text on page background', fgKey: 'ink', bgKey: 'bg', minRatio: 4.5 },
  {
    id: 'ink-on-surface',
    label: 'Primary text on card surface',
    fgKey: 'ink',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'ink-on-surface-muted',
    label: 'Primary text on muted surface',
    fgKey: 'ink',
    bgKey: 'surfaceMuted',
    minRatio: 4.5,
  },
  {
    id: 'secondary-on-surface',
    label: 'Secondary text on card surface',
    fgKey: 'inkSecondary',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'muted-on-surface',
    label: 'Muted metadata text on card surface',
    fgKey: 'inkMuted',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-surface',
    label: 'Accent link text on card surface',
    fgKey: 'accent',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-soft',
    label: 'Accent text on soft accent badge',
    fgKey: 'accent',
    bgKey: 'accentSoft',
    minRatio: 4.5,
  },
  {
    id: 'accent-ink-on-accent',
    label: 'Button text on accent fill',
    fgKey: 'accentInk',
    bgKey: 'accent',
    minRatio: 4.5,
  },
  {
    id: 'code-ink-on-bg',
    label: 'Fenced code text on code block',
    fgKey: 'codeInk',
    bgKey: 'codeBg',
    minRatio: 4.5,
  },
  {
    id: 'inline-code-on-bg',
    label: 'Inline code text on inline code pill',
    fgKey: 'inlineCodeInk',
    bgKey: 'inlineCodeBg',
    minRatio: 4.5,
  },
  {
    id: 'quote-ink-on-bg',
    label: 'Blockquote text on quote background',
    fgKey: 'quoteInk',
    bgKey: 'quoteBg',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-1-on-surface',
    label: 'Markdown H1 heading on card surface',
    fgKey: 'mdHeading1',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-2-on-surface',
    label: 'Markdown H2 heading on card surface',
    fgKey: 'mdHeading2',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-3-on-surface',
    label: 'Markdown H3 heading on card surface',
    fgKey: 'mdHeading3',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-4-on-surface',
    label: 'Markdown H4 heading on card surface',
    fgKey: 'mdHeading4',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-5-on-surface',
    label: 'Markdown H5 heading on card surface',
    fgKey: 'mdHeading5',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-heading-6-on-surface',
    label: 'Markdown H6 heading on card surface',
    fgKey: 'mdHeading6',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-strong-on-surface',
    label: 'Markdown bold text on card surface',
    fgKey: 'mdStrong',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-emphasis-on-surface',
    label: 'Markdown italic text on card surface',
    fgKey: 'mdEmphasis',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'md-list-marker-on-surface',
    label: 'Markdown list marker on card surface',
    fgKey: 'mdListMarker',
    bgKey: 'surface',
    minRatio: 4.5,
  },
];

/**
 * Runs a 20-pair WCAG AA readability audit against a complete palette token map.
 */
export function auditPaletteContrast(tokens: PaletteTokens, mode: StyleMode): ContrastAuditResult {
  const checks: ContrastCheckItem[] = CONTRAST_AUDIT_PAIRS.map((pair) => {
    const foreground = normalizeHexColor(tokens[pair.fgKey]) ?? '#000000';
    const background = normalizeHexColor(tokens[pair.bgKey]) ?? '#ffffff';
    const rawRatio = getRawContrastRatio(foreground, background);
    const ratio = Math.floor(rawRatio * 100) / 100;
    return {
      id: pair.id,
      label: pair.label,
      foreground,
      background,
      ratio,
      minRatio: pair.minRatio,
      pass: rawRatio >= pair.minRatio,
    };
  });

  const minRatioObserved = checks.reduce(
    (lowest, item) => (item.ratio < lowest ? item.ratio : lowest),
    Number.POSITIVE_INFINITY,
  );

  return {
    mode,
    pass: checks.every((item) => item.pass),
    minRatioObserved: Number.isFinite(minRatioObserved) ? minRatioObserved : 0,
    checks,
  };
}
