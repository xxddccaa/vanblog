// 后台字体注入公共逻辑：供「字体设置」页预览与全局编辑器预览注入（FontSync）共用。
// 与前台 packages/website/components/FontStyle/index.tsx 的注册表/构造逻辑保持一致（镜像一份，跨包不便直接 import）。

export interface AdminFontDef {
  value: string;
  label: string;
  family: string | null;
  href?: string;
}

export interface AdminFontSetting {
  mode?: 'off' | 'preset' | 'custom';
  scope?: 'body' | 'site';
  cnFont?: string;
  enFont?: string;
  fontFamily?: string;
  faces?: Array<{
    family?: string;
    src?: string;
    weight?: string;
    style?: string;
    format?: string;
  }>;
}

export const CN_FONTS: AdminFontDef[] = [
  { value: 'system', label: '系统默认（不下载）', family: null },
  { value: 'lxgw', label: '霞鹜文楷', family: 'LXGW WenKai', href: '/fonts/preset/lxgw/index.css' },
  { value: 'misans', label: 'MiSans（近苹方）', family: 'MiSans', href: '/fonts/preset/misans/index.css' },
  { value: 'songti', label: '思源宋体', family: 'Source Han Serif SC', href: '/fonts/preset/songti/index.css' },
];

export const EN_FONTS: AdminFontDef[] = [
  { value: 'system', label: '系统默认（不下载）', family: null },
  { value: 'ebgaramond', label: 'EB Garamond', family: 'EB Garamond', href: '/fonts/preset/ebg/index.css' },
  { value: 'inter', label: 'Inter', family: 'Inter', href: '/fonts/preset/inter/index.css' },
  { value: 'jetbrains', label: 'JetBrains Mono', family: 'JetBrains Mono', href: '/fonts/preset/jetbrains/index.css' },
];

export const SYSTEM_FALLBACK =
  '"PingFang SC", "Microsoft YaHei", -apple-system, system-ui, sans-serif';

// 表单控件还原用的系统 UI 字体栈（与前台一致）
export const UI_FONT_STACK =
  'ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

export const findFont = (list: AdminFontDef[], value?: string): AdminFontDef =>
  list.find((f) => f.value === value) || list[0];

const DANGEROUS_CSS_PATTERN =
  /<\/style|javascript:|data:|vbscript:|expression\s*\(|@import|url\s*\(/i;
const FONT_WEIGHT_PATTERN =
  /^(?:normal|bold|bolder|lighter|(?:1000|[1-9]\d{0,2})(?:\s+(?:1000|[1-9]\d{0,2}))?)$/i;
const FONT_STYLE_PATTERN =
  /^(?:normal|italic|oblique(?:\s+(-?\d{1,3})deg(?:\s+(-?\d{1,3})deg)?)?)$/i;
const ALLOWED_FONT_FORMATS = new Set(['woff2', 'woff', 'truetype', 'opentype']);

const isValidFontWeight = (value: string): boolean => {
  if (!FONT_WEIGHT_PATTERN.test(value)) {
    return false;
  }
  const parts = value.split(/\s+/);
  if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    return Number(parts[0]) <= Number(parts[1]);
  }
  return true;
};

const isValidFontStyle = (value: string): boolean => {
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
};

const hasDangerousCss = (v: string): boolean => DANGEROUS_CSS_PATTERN.test(v);

const escapeCss = (v: string): string =>
  String(v || '').replace(/["\\;<>(){}\r\n\u0000-\u001f\u007f]/g, '');

// Construct via RegExp so ES5 tsc target accepts the runtime Unicode property escape.
const FONT_FAMILY_STACK_PATTERN = new RegExp("^[\\p{L}\\p{N} ,'\"_.-]+$", 'u');

const hasBalancedFamilyQuotes = (stack: string): boolean => {
  const tokens = stack
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  if (!tokens.length) return false;
  for (const token of tokens) {
    const doubleQuoted = token.startsWith('"') && token.endsWith('"') && token.length >= 2;
    const singleQuoted = token.startsWith("'") && token.endsWith("'") && token.length >= 2;
    if (doubleQuoted) {
      const inner = token.slice(1, -1);
      if (!inner.trim() || inner.includes('"') || inner.includes("'")) return false;
    } else if (singleQuoted) {
      const inner = token.slice(1, -1);
      if (!inner.trim() || inner.includes("'") || inner.includes('"')) return false;
    } else if (token.includes('"') || token.includes("'")) {
      return false;
    }
  }
  return true;
};

const sanitizeFontFamilyStack = (v: string): string => {
  const raw = String(v || '');
  // Strip backslash escapes before re-checking keywords so payloads like @im\port cannot bypass the guard.
  const deEscaped = raw.replace(/[\u0000-\u001f\u007f\\]/g, '');
  if (hasDangerousCss(raw) || hasDangerousCss(deEscaped)) return '';
  // Preserve quotes around multi-word families while stripping CSS/HTML breakout chars.
  const cleaned = deEscaped.replace(/[;<>(){}\r\n]/g, '').trim();
  if (
    !cleaned ||
    hasDangerousCss(cleaned) ||
    cleaned.includes('/*') ||
    cleaned.includes('*/') ||
    !FONT_FAMILY_STACK_PATTERN.test(cleaned) ||
    !hasBalancedFamilyQuotes(cleaned)
  ) {
    return '';
  }
  return cleaned;
};

const sanitizeFontSrc = (src: string): string => {
  const raw = String(src || '').trim();
  if (!raw || /[<>'"(){};\\\u0000-\u001f\u007f]/.test(raw) || hasDangerousCss(raw)) {
    return '';
  }
  if (raw.startsWith('/static/')) {
    // Upload stems preserve plain ASCII spaces (0x20), so only reject control/tab/newline/non-ASCII whitespace.
    if (/[^\S ]/.test(raw)) {
      return '';
    }
    try {
      const decoded = decodeURIComponent(raw);
      if (
        /[\u0000-\u001f\u007f]/.test(decoded) ||
        /[^\S ]/.test(decoded) ||
        /(?:^|\/)\.\.(?:\/|$|\?|#)/.test(decoded) ||
        /\\/.test(decoded)
      ) {
        return '';
      }
      const pathOnly = decoded.split(/[?#]/, 1)[0];
      const relativePath = pathOnly.slice('/static/'.length);
      const fileName = relativePath.slice(relativePath.lastIndexOf('/') + 1);
      if (!relativePath.trim() || relativePath.endsWith('/') || !fileName.trim()) {
        return '';
      }
      return raw;
    } catch {
      return '';
    }
  }
  if (raw.startsWith('https://')) {
    if (/\s/.test(raw)) {
      return '';
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.hostname) {
        return raw;
      }
    } catch {
      return '';
    }
  }
  return '';
};

// preset 模式下需要按需加载的 @font-face 表 href（仅选中的字体，system 不加载）
export function getPresetHrefs(font: AdminFontSetting): string[] {
  if (!font || font.mode !== 'preset') return [];
  const hrefs: string[] = [];
  const en = findFont(EN_FONTS, font.enFont).href;
  const cn = findFont(CN_FONTS, font.cnFont).href;
  if (en) hrefs.push(en);
  if (cn) hrefs.push(cn);
  return hrefs;
}

// Build @font-face CSS for custom mode (allows only /static/ paths or https:// URLs).
export function buildFaceCss(font: AdminFontSetting): string {
  if (!font || font.mode !== 'custom') return '';
  const faces = Array.isArray(font.faces) ? font.faces : [];
  return faces
    .filter((f) => f && f.family && f.src)
    .map((f) => {
      if (hasDangerousCss(f.family as string)) return '';
      const family = escapeCss(f.family as string).trim();
      const src = sanitizeFontSrc(f.src as string);
      if (!family || !src) return '';
      const rawFormat = f.format ? escapeCss(f.format).trim().toLowerCase() : '';
      const format = ALLOWED_FONT_FORMATS.has(rawFormat) ? ` format("${rawFormat}")` : '';
      const rawWeight = escapeCss(f.weight || 'normal').trim();
      const weight =
        rawWeight && !hasDangerousCss(rawWeight) && isValidFontWeight(rawWeight)
          ? rawWeight
          : 'normal';
      const rawStyle = escapeCss(f.style || 'normal').trim();
      const style =
        rawStyle && !hasDangerousCss(rawStyle) && isValidFontStyle(rawStyle)
          ? rawStyle
          : 'normal';
      return `@font-face{font-family:"${family}";src:url("${src}")${format};font-weight:${weight};font-style:${style};font-display:swap;}`;
    })
    .filter(Boolean)
    .join('\n');
}

// 计算 font-family 栈：preset → 英文在前中文在后 + 系统回退；custom → 用户填写的栈。
// 两侧都 system（preset）或未填（custom）返回空字符串（表示不覆盖）。
export function buildFontFamily(font: AdminFontSetting): string {
  if (!font || font.mode === 'off') return '';
  if (font.mode === 'preset') {
    const en = findFont(EN_FONTS, font.enFont).family;
    const cn = findFont(CN_FONTS, font.cnFont).family;
    const parts: string[] = [];
    if (en) parts.push(`"${en}"`);
    if (cn) parts.push(`"${cn}"`);
    if (!parts.length) return '';
    return `${parts.join(', ')}, ${SYSTEM_FALLBACK}`;
  }
  // custom
  return sanitizeFontFamilyStack(font.fontFamily || '');
}

// 给指定作用域生成完整的字体 CSS（@font-face + font-family 规则 + 表单控件还原）。
// admin 编辑器预览容器固定为 .markdown-body，因此 selector 传 'html .markdown-body'。
export function buildScopedFontCss(font: AdminFontSetting, selector: string): string {
  if (!font || font.mode === 'off') return '';
  const family = buildFontFamily(font);
  const faceCss = buildFaceCss(font);
  if (!family && !faceCss) return '';
  const rules: string[] = [];
  if (faceCss) rules.push(faceCss);
  if (family) {
    rules.push(`${selector} { font-family: ${family} !important; }`);
    rules.push(
      `${selector} :is(button, input, select, textarea) { font-family: ${UI_FONT_STACK} !important; }`,
    );
  }
  return rules.join('\n');
}
