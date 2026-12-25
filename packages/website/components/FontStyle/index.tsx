import React from "react";
import type { FontSettingProp } from "../../api/getAllData";

// 内置字体注册表（与后台 Font 设置页的选项保持一致）。
// family 为 null 表示"系统默认，不下载"；href 为该字体子集化后的 @font-face 表。
export interface PresetFontDef {
  label: string;
  family: string | null;
  href?: string;
}

export const PRESET_CN_FONTS: Record<string, PresetFontDef> = {
  system: { label: "系统默认", family: null },
  lxgw: { label: "霞鹜文楷", family: "LXGW WenKai", href: "/fonts/preset/lxgw/index.css" },
  misans: { label: "MiSans（近苹方）", family: "MiSans", href: "/fonts/preset/misans/index.css" },
  songti: {
    label: "思源宋体",
    family: "Source Han Serif SC",
    href: "/fonts/preset/songti/index.css",
  },
};

export const PRESET_EN_FONTS: Record<string, PresetFontDef> = {
  system: { label: "系统默认", family: null },
  ebgaramond: {
    label: "EB Garamond",
    family: "EB Garamond",
    href: "/fonts/preset/ebg/index.css",
  },
  inter: { label: "Inter", family: "Inter", href: "/fonts/preset/inter/index.css" },
  jetbrains: {
    label: "JetBrains Mono",
    family: "JetBrains Mono",
    href: "/fonts/preset/jetbrains/index.css",
  },
};

// 系统回退栈（英文/中文都留"系统默认"时，即维持博客原本的字体观感）
const SYSTEM_FALLBACK =
  '"PingFang SC", "Microsoft YaHei", -apple-system, system-ui, "Segoe UI Emoji", "Segoe UI Symbol", sans-serif';

// 系统 UI 字体栈：内容区内的表单控件（按钮/输入/下拉/文本域）还原用，
// 让"点"的 UI 保持系统字体，只有"读"的内容套自定义字体。
const UI_FONT_STACK =
  'ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

// 内容根：body → 文章相关内容区 .vanblog-main（排除导航/侧栏/页脚/搜索）；site → 全站 body。
function contentRoot(scope: "body" | "site"): string {
  return scope === "site" ? "html body" : "html .vanblog-main";
}

// 主字体规则的选择器：内容根 + 正文容器 .markdown-body。
// .markdown-body 在 github-markdown.css 里有自己的 font-family（直接命中该元素），
// 仅靠内容根的继承会被它截断，所以必须把 .markdown-body 一起显式命中压过。
function fontFamilySelector(scope: "body" | "site"): string {
  return `${contentRoot(scope)}, html .markdown-body`;
}

// Tailwind preflight 给 button/input/select/textarea 设了 font-family:inherit，
// 扩大作用域后这些控件会继承正文字体；这里把内容根内的它们还原成系统 UI 字体。
function controlResetRule(scope: "body" | "site"): string {
  return `${contentRoot(scope)} :is(button, input, select, textarea) { font-family: ${UI_FONT_STACK} !important; }`;
}

const DANGEROUS_CSS_PATTERN =
  /<\/style|javascript:|data:|vbscript:|expression\s*\(|@import|url\s*\(/i;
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
const ALLOWED_FONT_FORMATS = new Set(["woff2", "woff", "truetype", "opentype"]);

function hasOwn<T extends object>(record: T, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function hasDangerousCss(value: string): boolean {
  return DANGEROUS_CSS_PATTERN.test(value);
}

function escapeFontFamily(value: string): string {
  return String(value || "").replace(/["\\;<>(){}\r\n\u0000-\u001f\u007f]/g, "");
}

const FONT_FAMILY_STACK_PATTERN = /^[\p{L}\p{N} ,'"_.-]+$/u;

function parseNormalizedFamilyTokens(stack: string): string[] | null {
  const tokens = stack
    .split(",")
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

function sanitizeFontFamilyStack(value: string): string {
  const raw = String(value || "");
  // Strip backslash escapes before re-checking keywords so payloads like @im\port cannot bypass the guard.
  const deEscaped = raw.replace(/[\u0000-\u001f\u007f\\]/g, "");
  if (hasDangerousCss(raw) || hasDangerousCss(deEscaped)) return "";
  // Preserve quotes around multi-word families while stripping CSS/HTML breakout chars.
  const cleaned = deEscaped.replace(/[;<>(){}\r\n]/g, "").trim();
  if (
    !cleaned ||
    hasDangerousCss(cleaned) ||
    cleaned.includes("/*") ||
    cleaned.includes("*/") ||
    !FONT_FAMILY_STACK_PATTERN.test(cleaned)
  ) {
    return "";
  }
  const tokens = parseNormalizedFamilyTokens(cleaned);
  return tokens ? tokens.join(", ") : "";
}

function sanitizeFontSrc(src: string): string {
  const raw = String(src || "").trim();
  if (!raw || /[<>'"(){};\\\u0000-\u001f\u007f]/.test(raw) || hasDangerousCss(raw)) {
    return "";
  }
  if (raw.startsWith("/static/")) {
    // Upload stems preserve plain ASCII spaces (0x20), so only reject control/tab/newline/non-ASCII whitespace.
    if (/[^\S ]/u.test(raw)) {
      return "";
    }
    try {
      const decoded = decodeURIComponent(raw);
      if (
        /[\u0000-\u001f\u007f]/.test(decoded) ||
        /[^\S ]/u.test(decoded) ||
        /(?:^|\/)\.\.(?:\/|$|\?|#)/.test(decoded) ||
        /\\/.test(decoded)
      ) {
        return "";
      }
      const pathOnly = decoded.split(/[?#]/, 1)[0];
      const relativePath = pathOnly.slice("/static/".length);
      const fileName = relativePath.slice(relativePath.lastIndexOf("/") + 1);
      if (!relativePath.trim() || relativePath.endsWith("/") || !fileName.trim()) {
        return "";
      }
      return raw;
    } catch {
      return "";
    }
  }
  if (raw.startsWith("https://")) {
    if (/\s/u.test(raw)) {
      return "";
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" && !parsed.username && !parsed.password && parsed.hostname) {
        return raw;
      }
    } catch {
      return "";
    }
  }
  return "";
}

function buildFaceCss(face: {
  family: string;
  src: string;
  weight?: string;
  style?: string;
  format?: string;
}): string {
  if (!face?.family || !face?.src) return "";
  if (hasDangerousCss(face.family)) return "";
  const family = escapeFontFamily(face.family).trim();
  const src = sanitizeFontSrc(face.src);
  if (!family || !src) return "";

  const rawFormat = face.format ? escapeFontFamily(face.format).trim().toLowerCase() : "";
  const format = ALLOWED_FONT_FORMATS.has(rawFormat) ? ` format("${rawFormat}")` : "";
  const rawWeight = face.weight ? escapeFontFamily(face.weight).trim() : "";
  const weight =
    rawWeight && !hasDangerousCss(rawWeight) && isValidFontWeight(rawWeight)
      ? `  font-weight: ${rawWeight};\n`
      : "";
  const rawStyle = face.style ? escapeFontFamily(face.style).trim() : "";
  const style =
    rawStyle && !hasDangerousCss(rawStyle) && isValidFontStyle(rawStyle)
      ? `  font-style: ${rawStyle};\n`
      : "";
  return `@font-face {
  font-family: "${family}";
  src: url("${src}")${format};
  font-display: swap;
${weight}${style}}`;
}

// 预设模式：英文字体在前、中文字体在后（逐字形回退实现"英文用 A、中文用 B"），
// 未选（system）的一侧自动回退到系统字体。
function presetFontFamily(font: FontSettingProp): string {
  const enKey = font.enFont || "system";
  const cnKey = font.cnFont || "system";
  const en = hasOwn(PRESET_EN_FONTS, enKey) ? PRESET_EN_FONTS[enKey]?.family : null;
  const cn = hasOwn(PRESET_CN_FONTS, cnKey) ? PRESET_CN_FONTS[cnKey]?.family : null;
  const parts: string[] = [];
  if (en) parts.push(`"${en}"`);
  if (cn) parts.push(`"${cn}"`);
  if (!parts.length) return ""; // 两侧都系统默认 → 不注入
  return `${parts.join(", ")}, ${SYSTEM_FALLBACK}`;
}

export function buildFontCss(font?: FontSettingProp): string {
  if (!font || (font.mode !== "preset" && font.mode !== "custom")) return "";
  const scope: "body" | "site" = font.scope === "site" ? "site" : "body";
  const selector = fontFamilySelector(scope);

  if (font.mode === "preset") {
    const stack = presetFontFamily(font);
    if (!stack) return "";
    return `${selector} { font-family: ${stack} !important; }\n${controlResetRule(scope)}`;
  }

  // custom
  const faces = Array.isArray(font.faces) ? font.faces : [];
  const faceCss = faces.map(buildFaceCss).filter(Boolean).join("\n");
  const stack = sanitizeFontFamilyStack(font.fontFamily || "");
  const familyRule = stack
    ? `${selector} { font-family: ${stack} !important; }\n${controlResetRule(scope)}`
    : "";
  return [faceCss, familyRule].filter(Boolean).join("\n");
}

// 预设模式下需要按需加载的 @font-face 表（仅选中的字体，system 不加载）
function presetHrefs(font: FontSettingProp): string[] {
  const hrefs: string[] = [];
  const enKey = font.enFont || "system";
  const cnKey = font.cnFont || "system";
  const en = hasOwn(PRESET_EN_FONTS, enKey) ? PRESET_EN_FONTS[enKey]?.href : undefined;
  const cn = hasOwn(PRESET_CN_FONTS, cnKey) ? PRESET_CN_FONTS[cnKey]?.href : undefined;
  if (en) hrefs.push(en);
  if (cn) hrefs.push(cn);
  return hrefs;
}

const ASSET_VERSION =
  process.env.NEXT_PUBLIC_MARKDOWN_THEME_ASSET_VERSION || "dev";

export default function FontStyle(props: { font?: FontSettingProp }) {
  const font = props.font;
  if (!font || (font.mode !== "preset" && font.mode !== "custom")) return null;
  const scope: "body" | "site" = font.scope === "site" ? "site" : "body";

  const css = buildFontCss(font);
  const hrefs = font.mode === "preset" ? presetHrefs(font) : [];
  if (!css && !hrefs.length) return null;

  return (
    <>
      {hrefs.map((href) => (
        // precedence 让 React 19 把样式表当作可提升资源：跨 SSR/hydration 按 href 去重并
        // 提升到 <head>，避免服务端渲染在 head、客户端又在 body 各插一份的重复问题。
        <link
          key={href}
          rel="stylesheet"
          href={`${href}?v=${ASSET_VERSION}`}
          precedence="vanblog-font"
        />
      ))}
      {css ? (
        // <style> 需同时带 href(去重键) + precedence，React 19 才会去重并提升。
        <style
          href={`vanblog-font-${font.mode}-${scope}`}
          precedence="vanblog-font"
          data-vb-font={font.mode}
        >
          {css}
        </style>
      ) : null}
    </>
  );
}
