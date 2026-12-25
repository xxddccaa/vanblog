import { BadRequestException } from '@nestjs/common';
import {
  defaultFontSetting,
  FontFace,
  FontMode,
  FontScope,
  FontSetting,
} from 'src/types/setting.dto';

export const FONT_MODES: readonly FontMode[] = ['off', 'preset', 'custom'];
export const FONT_SCOPES: readonly FontScope[] = ['body', 'site'];
export const PRESET_CN_FONT_IDS = ['system', 'lxgw', 'misans', 'songti'] as const;
export const PRESET_EN_FONT_IDS = ['system', 'ebgaramond', 'inter', 'jetbrains'] as const;
export const FONT_FACE_FORMATS = ['woff2', 'woff', 'truetype', 'opentype'] as const;

const MAX_FACES = 50;
const MAX_FONT_FAMILY_LENGTH = 500;
const MAX_FACE_FAMILY_LENGTH = 120;
const MAX_FACE_SRC_LENGTH = 500;
const MAX_FACE_DESCRIPTOR_LENGTH = 32;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const DANGEROUS_CSS_PATTERN =
  /<\/style|javascript:|data:|vbscript:|expression\s*\(|@import|url\s*\(/i;
const FORBIDDEN_CSS_CHARS = /[<>'"(){};\\]/u;
const FONT_FAMILY_ITEM_PATTERN = /^[\p{L}\p{N} _.-]+$/u;
const FONT_FAMILY_STACK_PATTERN = /^[\p{L}\p{N} ,'"_.-]+$/u;
const FONT_WEIGHT_PATTERN =
  /^(?:normal|bold|bolder|lighter|(?:1000|[1-9]\d{0,2})(?:\s+(?:1000|[1-9]\d{0,2}))?)$/i;
const FONT_STYLE_PATTERN =
  /^(?:normal|italic|oblique(?:\s+(-?\d{1,3})deg(?:\s+(-?\d{1,3})deg)?)?)$/i;

function isValidFontWeight(value: string): boolean {
  if (!FONT_WEIGHT_PATTERN.test(value)) {
    return false;
  }
  const parts = value.split(/\s+/);
  if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    return Number(parts[0]) <= Number(parts[1]);
  }
  return true;
}

function isValidFontStyle(value: string): boolean {
  const match = value.match(FONT_STYLE_PATTERN);
  if (!match) {
    return false;
  }
  if (match[1] !== undefined) {
    const first = Number(match[1]);
    if (first < -90 || first > 90) {
      return false;
    }
    if (match[2] !== undefined) {
      const second = Number(match[2]);
      if (second < -90 || second > 90 || first > second) {
        return false;
      }
    }
  }
  return true;
}

const invalid = (field: string, message: string) =>
  new BadRequestException({
    statusCode: 400,
    message: `Invalid font setting "${field}": ${message}`,
    code: 'FONT_INVALID_INPUT',
    field,
  });

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function hasDangerousCss(value: string): boolean {
  return CONTROL_CHARACTERS.test(value) || DANGEROUS_CSS_PATTERN.test(value);
}

function isSafeFontSrc(src: string): boolean {
  if (!src || src.length > MAX_FACE_SRC_LENGTH) return false;
  if (FORBIDDEN_CSS_CHARS.test(src) || hasDangerousCss(src)) {
    return false;
  }

  if (src.startsWith('/static/')) {
    // Upload stems preserve plain ASCII spaces (0x20), so only reject control/tab/newline/non-ASCII whitespace.
    if (/[^\S ]/u.test(src)) {
      return false;
    }
    try {
      const decoded = decodeURIComponent(src);
      if (
        CONTROL_CHARACTERS.test(decoded) ||
        /[^\S ]/u.test(decoded) ||
        /(?:^|\/)\.\.(?:\/|$|\?|#)/u.test(decoded) ||
        /\\/u.test(decoded)
      ) {
        return false;
      }
      const pathOnly = decoded.split(/[?#]/, 1)[0];
      const relativePath = pathOnly.slice('/static/'.length);
      const fileName = relativePath.slice(relativePath.lastIndexOf('/') + 1);
      if (!relativePath.trim() || relativePath.endsWith('/') || !fileName.trim()) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  if (src.startsWith('https://')) {
    if (/\s/u.test(src)) {
      return false;
    }
    try {
      const parsed = new URL(src);
      return (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        Boolean(parsed.hostname)
      );
    } catch {
      return false;
    }
  }

  return false;
}

function parseNormalizedFamilyTokens(stack: string): string[] | null {
  const tokens = stack
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  if (!tokens.length) return null;
  for (const token of tokens) {
    const doubleQuoted = token.startsWith('"') && token.endsWith('"') && token.length >= 2;
    const singleQuoted = token.startsWith("'") && token.endsWith("'") && token.length >= 2;
    if (doubleQuoted) {
      const inner = token.slice(1, -1);
      if (!inner.trim() || inner.includes('"') || inner.includes("'")) return null;
    } else if (singleQuoted) {
      const inner = token.slice(1, -1);
      if (!inner.trim() || inner.includes("'") || inner.includes('"')) return null;
    } else if (token.includes('"') || token.includes("'")) {
      return null;
    }
  }
  return tokens;
}

function normalizeFontFamilyStack(value: unknown, field = 'fontFamily'): string {
  if (typeof value !== 'string') {
    throw invalid(field, 'expected a string');
  }
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_FONT_FAMILY_LENGTH) {
    throw invalid(field, `longer than ${MAX_FONT_FAMILY_LENGTH} characters`);
  }
  if (hasDangerousCss(trimmed) || /[<>(){};\\]/u.test(trimmed)) {
    throw invalid(field, 'contains disallowed CSS or HTML characters');
  }
  if (!FONT_FAMILY_STACK_PATTERN.test(trimmed)) {
    throw invalid(field, 'contains invalid characters');
  }
  const tokens = parseNormalizedFamilyTokens(trimmed);
  if (!tokens) {
    throw invalid(field, 'contains invalid characters');
  }
  return tokens.join(', ');
}

function normalizeFontFace(raw: unknown, index: number): FontFace {
  const prefix = `faces[${index}]`;
  if (!isRecord(raw)) {
    throw invalid(prefix, 'expected an object');
  }

  if (typeof raw.family !== 'string') {
    throw invalid(`${prefix}.family`, 'expected a string');
  }
  const family = raw.family.trim();
  if (!family || family.length > MAX_FACE_FAMILY_LENGTH) {
    throw invalid(`${prefix}.family`, `must be between 1 and ${MAX_FACE_FAMILY_LENGTH} characters`);
  }
  if (hasDangerousCss(family) || FORBIDDEN_CSS_CHARS.test(family) || !FONT_FAMILY_ITEM_PATTERN.test(family)) {
    throw invalid(`${prefix}.family`, 'contains invalid characters');
  }

  if (typeof raw.src !== 'string') {
    throw invalid(`${prefix}.src`, 'expected a string');
  }
  if (CONTROL_CHARACTERS.test(raw.src) || /[^\S ]/u.test(raw.src)) {
    throw invalid(`${prefix}.src`, 'must be a safe /static/ path or https:// URL');
  }
  const src = raw.src.trim();
  if (!isSafeFontSrc(src)) {
    throw invalid(`${prefix}.src`, 'must be a safe /static/ path or https:// URL');
  }

  const face: FontFace = { family, src };

  if (raw.weight !== undefined && raw.weight !== null) {
    if (typeof raw.weight !== 'string') {
      throw invalid(`${prefix}.weight`, 'expected a string');
    }
    const weight = raw.weight.trim();
    if (weight) {
      if (
        weight.length > MAX_FACE_DESCRIPTOR_LENGTH ||
        hasDangerousCss(weight) ||
        !isValidFontWeight(weight)
      ) {
        throw invalid(`${prefix}.weight`, 'invalid font-weight value');
      }
      face.weight = weight;
    }
  }

  if (raw.style !== undefined && raw.style !== null) {
    if (typeof raw.style !== 'string') {
      throw invalid(`${prefix}.style`, 'expected a string');
    }
    const style = raw.style.trim();
    if (style) {
      if (
        style.length > MAX_FACE_DESCRIPTOR_LENGTH ||
        hasDangerousCss(style) ||
        !isValidFontStyle(style)
      ) {
        throw invalid(`${prefix}.style`, 'invalid font-style value');
      }
      face.style = style;
    }
  }

  if (raw.format !== undefined && raw.format !== null) {
    if (typeof raw.format !== 'string') {
      throw invalid(`${prefix}.format`, 'expected a string');
    }
    const format = raw.format.trim().toLowerCase();
    if (format) {
      if (!(FONT_FACE_FORMATS as readonly string[]).includes(format)) {
        throw invalid(`${prefix}.format`, `expected one of ${FONT_FACE_FORMATS.join(', ')}`);
      }
      face.format = format;
    }
  }

  return face;
}

/**
 * Strictly validates and normalizes a font setting update merged over `base`.
 * Rejects any unsafe CSS/HTML payloads or disallowed URL protocols.
 */
export function normalizeFontSetting(
  input: unknown,
  base: FontSetting = defaultFontSetting,
): FontSetting {
  if (!isRecord(input)) {
    throw invalid('body', 'expected an object');
  }

  const next: FontSetting = {
    ...defaultFontSetting,
    ...base,
    faces: Array.isArray(base?.faces) ? base.faces.map((face) => ({ ...face })) : [],
  };

  if (input.mode !== undefined) {
    if (typeof input.mode !== 'string' || !(FONT_MODES as readonly string[]).includes(input.mode)) {
      throw invalid('mode', `expected one of ${FONT_MODES.join(', ')}`);
    }
    next.mode = input.mode as FontMode;
  }

  if (input.scope !== undefined) {
    if (
      typeof input.scope !== 'string' ||
      !(FONT_SCOPES as readonly string[]).includes(input.scope)
    ) {
      throw invalid('scope', `expected one of ${FONT_SCOPES.join(', ')}`);
    }
    next.scope = input.scope as FontScope;
  }

  if (input.cnFont !== undefined) {
    if (
      typeof input.cnFont !== 'string' ||
      !(PRESET_CN_FONT_IDS as readonly string[]).includes(input.cnFont)
    ) {
      throw invalid('cnFont', `expected one of ${PRESET_CN_FONT_IDS.join(', ')}`);
    }
    next.cnFont = input.cnFont;
  }

  if (input.enFont !== undefined) {
    if (
      typeof input.enFont !== 'string' ||
      !(PRESET_EN_FONT_IDS as readonly string[]).includes(input.enFont)
    ) {
      throw invalid('enFont', `expected one of ${PRESET_EN_FONT_IDS.join(', ')}`);
    }
    next.enFont = input.enFont;
  }

  if (input.fontFamily !== undefined) {
    next.fontFamily = normalizeFontFamilyStack(input.fontFamily);
  }

  if (input.faces !== undefined) {
    if (!Array.isArray(input.faces)) {
      throw invalid('faces', 'expected an array');
    }
    if (input.faces.length > MAX_FACES) {
      throw invalid('faces', `at most ${MAX_FACES} font faces are allowed`);
    }
    next.faces = input.faces.map((face, index) => normalizeFontFace(face, index));
  }

  return next;
}

/** Validates a standalone font setting payload strictly against defaults. */
export function validateFontSetting(input: unknown): FontSetting {
  return normalizeFontSetting(input, defaultFontSetting);
}

/**
 * Lenient read path for persisted records: falls back invalid fields to defaults
 * and drops unsafe faces so legacy database entries cannot break page rendering.
 */
export function normalizeStoredFontSetting(value: unknown): FontSetting {
  const result: FontSetting = {
    ...defaultFontSetting,
    faces: [],
  };
  if (!isRecord(value)) {
    return result;
  }

  if (typeof value.mode === 'string' && (FONT_MODES as readonly string[]).includes(value.mode)) {
    result.mode = value.mode as FontMode;
  }
  if (typeof value.scope === 'string' && (FONT_SCOPES as readonly string[]).includes(value.scope)) {
    result.scope = value.scope as FontScope;
  }
  if (
    typeof value.cnFont === 'string' &&
    (PRESET_CN_FONT_IDS as readonly string[]).includes(value.cnFont)
  ) {
    result.cnFont = value.cnFont;
  }
  if (
    typeof value.enFont === 'string' &&
    (PRESET_EN_FONT_IDS as readonly string[]).includes(value.enFont)
  ) {
    result.enFont = value.enFont;
  }
  try {
    if (value.fontFamily !== undefined) {
      result.fontFamily = normalizeFontFamilyStack(value.fontFamily);
    }
  } catch {
    result.fontFamily = '';
  }
  if (Array.isArray(value.faces)) {
    const safeFaces: FontFace[] = [];
    for (let i = 0; i < Math.min(value.faces.length, MAX_FACES); i += 1) {
      try {
        safeFaces.push(normalizeFontFace(value.faces[i], i));
      } catch {
        // Drop unsafe legacy entries while preserving valid faces.
      }
    }
    result.faces = safeFaces;
  }

  return result;
}
