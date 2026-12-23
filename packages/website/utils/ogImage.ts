import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sharp, { type OverlayOptions } from "sharp";

import type { StyleConfigV1 } from "@vanblog/style-engine";
import {
  buildShareThemeFromStyleConfig,
  getStyleThemeDigest,
  mixHexColors,
  resolveContrastSafeColor,
  type ResolvedShareTheme,
} from "./shareTheme";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const FONT_FAMILY = "WenQuanYi Micro Hei";
const MAX_CONCURRENT_RENDERS = 2;
const MAX_QUEUE_WAITERS = 24;
const SEMAPHORE_WAIT_MS = 2500;
const SHARP_TIMEOUT_SECONDS = 3;
const MAX_CACHE_ENTRIES = 64;
const MAX_FALLBACK_CACHE_ENTRIES = 16;

interface FontCmapData {
  family: string;
  glyphCount: number;
  ranges: Array<[number, number]>;
}

export type OgTemplateInput =
  | {
      discoverable: false;
      kind: "fallback";
      siteName?: string;
      siteDesc?: string;
      styleConfig?: StyleConfigV1;
    }
  | {
      discoverable: true;
      kind: "post" | "work";
      title: string;
      summary?: string;
      category?: string;
      tags?: string[];
      author?: string;
      siteName?: string;
      siteDesc?: string;
      styleConfig?: StyleConfigV1;
      versionTag?: string;
    }
  | {
      discoverable: true;
      kind: "series";
      title: string;
      summary?: string;
      publishedCount?: number;
      siteName?: string;
      siteDesc?: string;
      styleConfig?: StyleConfigV1;
      versionTag?: string;
    };

export interface GlyphCoverageResult {
  total: number;
  supported: number;
  ratio: number;
  sanitized: string;
}

let resolvedAssetPaths: { fontPath: string; cmapPath: string } | null = null;
let cachedCmap: FontCmapData | null = null;

function resolveOgFontAssets(): { fontPath: string; cmapPath: string } {
  if (resolvedAssetPaths) {
    return resolvedAssetPaths;
  }
  const candidates = [
    path.join(process.cwd(), "public", "fonts", "og"),
    path.join(process.cwd(), "packages", "website", "public", "fonts", "og"),
  ];
  for (const dir of candidates) {
    const fontPath = path.join(dir, "og-cjk-sans.ttf");
    const cmapPath = path.join(dir, "og-cjk-sans.cmap.json");
    if (fs.existsSync(fontPath) && fs.existsSync(cmapPath)) {
      resolvedAssetPaths = { fontPath, cmapPath };
      return resolvedAssetPaths;
    }
  }
  throw new Error("Offline OG font assets not found");
}

function loadFontCmap(): FontCmapData {
  if (cachedCmap) {
    return cachedCmap;
  }
  const { cmapPath } = resolveOgFontAssets();
  const parsed = JSON.parse(fs.readFileSync(cmapPath, "utf8")) as FontCmapData;
  if (!parsed || !Array.isArray(parsed.ranges)) {
    throw new Error("Invalid OG font cmap metadata");
  }
  cachedCmap = parsed;
  return cachedCmap;
}

function isCodePointInRanges(ranges: Array<[number, number]>, codePoint: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (codePoint < range[0]) {
      hi = mid - 1;
    } else if (codePoint > range[1]) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * Checks Unicode coverage against the bundled CJK sans subset and strips unsupported
 * code points (e.g. supplementary emojis) so Pango never draws missing-glyph boxes.
 */
export function checkGlyphCoverage(rawText: unknown, maxLength = 240): GlyphCoverageResult {
  const cleaned = String(rawText ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return { total: 0, supported: 0, ratio: 1, sanitized: "" };
  }
  const { ranges } = loadFontCmap();
  const kept: string[] = [];
  let total = 0;
  let supported = 0;

  for (let i = 0; i < cleaned.length; ) {
    const cp = cleaned.codePointAt(i);
    if (cp === undefined) {
      break;
    }
    const step = cp > 0xffff ? 2 : 1;
    const charStr = cleaned.slice(i, i + step);
    i += step;

    if (cp === 32) {
      kept.push(" ");
      continue;
    }
    total += 1;
    if (isCodePointInRanges(ranges, cp)) {
      supported += 1;
      kept.push(charStr);
    }
  }

  let sanitized = kept.join("").replace(/\s+/g, " ").trim();
  if (maxLength > 0 && sanitized.length > maxLength) {
    sanitized = `${sanitized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}...`;
  }

  return {
    total,
    supported,
    ratio: total > 0 ? supported / total : 1,
    sanitized,
  };
}

function resolveRenderableText(
  rawText: unknown,
  fallbackText: string,
  maxLength: number,
): string {
  const coverage = checkGlyphCoverage(rawText, maxLength);
  if (!coverage.sanitized || coverage.ratio < 0.5) {
    const fallbackCoverage = checkGlyphCoverage(fallbackText, maxLength);
    return fallbackCoverage.sanitized;
  }
  return coverage.sanitized;
}

function escapePango(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const pngCache = new Map<string, Buffer>();
const inFlightRenders = new Map<string, Promise<Buffer>>();
const fallbackCache = new Map<string, Buffer>();
const fallbackInFlight = new Map<string, Promise<Buffer>>();
let emergencyPngCache: Buffer | null = null;
let activeRenders = 0;
const waitQueue: Array<{ resolve: () => void; timer: ReturnType<typeof setTimeout> }> = [];

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Synthesizes a valid 1200x630 dark-slate PNG in pure Node.js without invoking
 * libvips or touching the semaphore queue, ensuring fallback never throws a 500.
 */
function buildEmergencyMinimalPng(): Buffer {
  if (emergencyPngCache) {
    return emergencyPngCache;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(OG_WIDTH, 0);
  ihdr.writeUInt32BE(OG_HEIGHT, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + OG_WIDTH * 3;
  const raw = Buffer.alloc(stride * OG_HEIGHT);
  for (let y = 0; y < OG_HEIGHT; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < OG_WIDTH; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = 15;
      raw[px + 1] = 23;
      raw[px + 2] = 42;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  emergencyPngCache = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
  return emergencyPngCache;
}

function getCachedBufferFrom(cache: Map<string, Buffer>, key: string): Buffer | null {
  const hit = cache.get(key);
  if (!hit) {
    return null;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setCachedBufferIn(
  cache: Map<string, Buffer>,
  maxEntries: number,
  key: string,
  buf: Buffer,
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, buf);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cache.delete(oldestKey);
  }
}

export function clearOgCacheForTests(): void {
  pngCache.clear();
  inFlightRenders.clear();
  fallbackCache.clear();
  fallbackInFlight.clear();
}

async function withRenderSemaphore<T>(task: () => Promise<T>): Promise<T> {
  if (activeRenders >= MAX_CONCURRENT_RENDERS) {
    if (waitQueue.length >= MAX_QUEUE_WAITERS) {
      throw new Error("OG render queue saturated");
    }
    await new Promise<void>((resolve, reject) => {
      const entry = {
        resolve: () => {
          clearTimeout(entry.timer);
          resolve();
        },
        timer: setTimeout(() => {
          const idx = waitQueue.indexOf(entry);
          if (idx >= 0) {
            waitQueue.splice(idx, 1);
          }
          reject(new Error("OG render queue timeout"));
        }, SEMAPHORE_WAIT_MS),
      };
      waitQueue.push(entry);
    });
  }

  activeRenders += 1;
  try {
    return await task();
  } finally {
    activeRenders -= 1;
    const nextWaiter = waitQueue.shift();
    if (nextWaiter) {
      nextWaiter.resolve();
    }
  }
}

function resolveOgAccentText(theme: ResolvedShareTheme): string {
  return resolveContrastSafeColor(
    theme.palette.accent,
    theme.palette.surface,
    4.5,
    "#f8fafc",
    "#0f172a",
  );
}

function buildSvgMotifOverlay(theme: ResolvedShareTheme, seed: string): {
  defs: string;
  layer: string;
} {
  const { palette, motif, mode } = theme;
  const lineOpacity = mode === "dark" ? 0.16 : 0.22;
  const dotOpacity = mode === "dark" ? 0.2 : 0.16;

  if (motif === "grid") {
    return {
      defs: `<pattern id="motif-${seed}" width="40" height="40" patternUnits="userSpaceOnUse">
        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="${palette.borderStrong}" stroke-opacity="${lineOpacity}" stroke-width="1"/>
      </pattern>`,
      layer: `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#motif-${seed})"/>`,
    };
  }

  if (motif === "dots") {
    return {
      defs: `<pattern id="motif-${seed}" width="26" height="26" patternUnits="userSpaceOnUse">
        <circle cx="3" cy="3" r="1.4" fill="${palette.accent}" fill-opacity="${dotOpacity}"/>
      </pattern>`,
      layer: `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#motif-${seed})"/>`,
    };
  }

  if (motif === "editorial") {
    return {
      defs: `<pattern id="motif-${seed}" width="18" height="18" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="0.9" fill="${palette.borderStrong}" fill-opacity="${mode === "dark" ? 0.16 : 0.2}"/>
      </pattern>`,
      layer: `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#motif-${seed})"/>
        <rect x="20" y="20" width="${OG_WIDTH - 40}" height="${OG_HEIGHT - 40}" fill="none" stroke="${palette.borderStrong}" stroke-opacity="0.45" stroke-width="1"/>`,
    };
  }

  return {
    defs: `<radialGradient id="glowA-${seed}" cx="86%" cy="16%" r="50%">
        <stop offset="0%" stop-color="${palette.accent}" stop-opacity="${mode === "dark" ? 0.26 : 0.16}"/>
        <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glowB-${seed}" cx="14%" cy="88%" r="48%">
        <stop offset="0%" stop-color="${palette.quoteBorder}" stop-opacity="${mode === "dark" ? 0.2 : 0.12}"/>
        <stop offset="100%" stop-color="${palette.quoteBorder}" stop-opacity="0"/>
      </radialGradient>`,
    layer: `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#glowA-${seed})"/>
      <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#glowB-${seed})"/>`,
  };
}

function buildBackdropSvg(
  kind: "post" | "work" | "series" | "fallback",
  theme: ResolvedShareTheme,
): Buffer {
  const { palette, mode, motif } = theme;
  const isEditorial = motif === "editorial";
  const cardRx = isEditorial ? 0 : Math.min(28, Math.max(8, Math.round(theme.radius.lg * 1.35)));
  const bgStart = mixHexColors(palette.bg, palette.surfaceMuted, 0.5);
  const bgMid = palette.bg;
  const bgEnd = mixHexColors(palette.bg, palette.accentSoft, mode === "dark" ? 0.45 : 0.65);
  const cardStroke = mode === "dark" ? palette.borderStrong : palette.border;
  const cardFillOpacity = mode === "dark" ? 0.9 : 0.95;
  const motifOverlay = buildSvgMotifOverlay(theme, kind);
  const orbOpacity = mode === "dark" ? 0.2 : 0.14;

  const editorialTopRule = isEditorial
    ? `<rect x="44" y="42" width="1112" height="4" fill="${palette.accent}"/>
       <rect x="44" y="52" width="1112" height="1" fill="${palette.borderStrong}"/>`
    : "";

  const clipRect = (x: number, y: number, w: number, h: number) =>
    `<clipPath id="card-clip-${kind}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cardRx}"/></clipPath>`;

  const ambientOrbDef = (cx: string, cy: string, r: string) =>
    `<radialGradient id="ambient-${kind}" cx="${cx}" cy="${cy}" r="${r}">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="${orbOpacity}"/>
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0"/>
    </radialGradient>`;

  if (kind === "work") {
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bgStart}"/>
            <stop offset="55%" stop-color="${bgMid}"/>
            <stop offset="100%" stop-color="${bgEnd}"/>
          </linearGradient>
          ${ambientOrbDef("84%", "32%", "32%")}
          ${motifOverlay.defs}
          ${clipRect(44, 42, 1112, 546)}
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        ${motifOverlay.layer}
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#ambient-${kind})"/>
        <rect x="44" y="42" width="1112" height="546" rx="${cardRx}" fill="${palette.surface}" fill-opacity="${cardFillOpacity}" stroke="${cardStroke}" stroke-width="1.5"/>
        <g clip-path="url(#card-clip-${kind})">
          ${editorialTopRule || `<rect x="44" y="42" width="10" height="546" fill="${palette.accent}"/>`}
        </g>
        <circle cx="1012" cy="212" r="96" fill="none" stroke="${palette.accent}" stroke-opacity="0.28" stroke-width="1.5"/>
        <circle cx="1012" cy="212" r="56" fill="${palette.accent}" fill-opacity="0.1"/>
        <circle cx="1012" cy="212" r="12" fill="${palette.accent}" fill-opacity="0.72"/>
        <rect x="92" y="502" width="1016" height="1" fill="${palette.border}"/>
      </svg>`,
    );
  }

  if (kind === "series") {
    const spineColor = mixHexColors(palette.surfaceElevated, palette.accent, 0.24);
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bgStart}"/>
            <stop offset="55%" stop-color="${bgMid}"/>
            <stop offset="100%" stop-color="${bgEnd}"/>
          </linearGradient>
          ${ambientOrbDef("88%", "18%", "34%")}
          ${motifOverlay.defs}
          ${clipRect(44, 42, 1112, 546)}
          <clipPath id="spine-clip-${kind}"><rect x="908" y="160" width="144" height="202" rx="${Math.min(14, cardRx)}"/></clipPath>
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        ${motifOverlay.layer}
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#ambient-${kind})"/>
        <rect x="44" y="42" width="1112" height="546" rx="${cardRx}" fill="${palette.surface}" fill-opacity="${cardFillOpacity}" stroke="${cardStroke}" stroke-width="1.5"/>
        <g clip-path="url(#card-clip-${kind})">
          ${editorialTopRule}
        </g>
        <rect x="932" y="138" width="144" height="202" rx="${Math.min(14, cardRx)}" fill="${palette.surfaceMuted}" stroke="${palette.borderStrong}" stroke-width="1.5"/>
        <rect x="908" y="160" width="144" height="202" rx="${Math.min(14, cardRx)}" fill="${spineColor}" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="1.5"/>
        <g clip-path="url(#spine-clip-${kind})">
          <rect x="908" y="160" width="12" height="202" fill="${palette.accent}"/>
        </g>
        <rect x="96" y="496" width="1008" height="1" fill="${palette.border}"/>
      </svg>`,
    );
  }

  if (kind === "fallback") {
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bgStart}"/>
            <stop offset="50%" stop-color="${bgMid}"/>
            <stop offset="100%" stop-color="${bgEnd}"/>
          </linearGradient>
          ${ambientOrbDef("84%", "20%", "38%")}
          ${motifOverlay.defs}
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        ${motifOverlay.layer}
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#ambient-${kind})"/>
        <rect x="64" y="60" width="1072" height="510" rx="${cardRx}" fill="${palette.surface}" fill-opacity="${cardFillOpacity}" stroke="${cardStroke}" stroke-width="1.5"/>
        <rect x="112" y="128" width="56" height="6" rx="${isEditorial ? 0 : 3}" fill="${palette.accent}"/>
      </svg>`,
    );
  }

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bgStart}"/>
          <stop offset="55%" stop-color="${bgMid}"/>
          <stop offset="100%" stop-color="${bgEnd}"/>
        </linearGradient>
        ${ambientOrbDef("90%", "14%", "36%")}
        ${motifOverlay.defs}
        ${clipRect(44, 42, 1112, 546)}
      </defs>
      <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
      ${motifOverlay.layer}
      <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#ambient-${kind})"/>
      <rect x="44" y="42" width="1112" height="546" rx="${cardRx}" fill="${palette.surface}" fill-opacity="${cardFillOpacity}" stroke="${cardStroke}" stroke-width="1.5"/>
      <g clip-path="url(#card-clip-${kind})">
        ${editorialTopRule || `<rect x="44" y="42" width="10" height="546" fill="${palette.accent}"/>`}
      </g>
      <rect x="96" y="496" width="1008" height="1" fill="${palette.border}"/>
    </svg>`,
  );
}

interface TextLayerSpec {
  markup: string;
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

async function renderTextLayer(
  fontPath: string,
  spec: TextLayerSpec,
): Promise<OverlayOptions | null> {
  if (!spec.markup.trim()) {
    return null;
  }
  const safeWidth = Math.min(spec.width, OG_WIDTH - spec.left);
  const safeHeight = Math.min(spec.maxHeight, OG_HEIGHT - spec.top);
  if (safeWidth <= 0 || safeHeight <= 0) {
    return null;
  }

  const pipeline = sharp({
    text: {
      text: spec.markup,
      fontfile: fontPath,
      font: FONT_FAMILY,
      rgba: true,
      width: safeWidth,
      dpi: 72,
      spacing: 8,
    },
  }).timeout({ seconds: SHARP_TIMEOUT_SECONDS });

  const rawBuf = await pipeline.png().toBuffer();
  const meta = await sharp(rawBuf).metadata();
  const width = Number(meta.width || 0);
  const height = Number(meta.height || 0);
  if (width <= 0 || height <= 0) {
    return null;
  }

  const finalBuf =
    width > safeWidth || height > safeHeight
      ? await sharp(rawBuf)
          .extract({
            left: 0,
            top: 0,
            width: Math.min(width, safeWidth),
            height: Math.min(height, safeHeight),
          })
          .png()
          .toBuffer()
      : rawBuf;

  return {
    input: finalBuf,
    left: spec.left,
    top: spec.top,
  };
}

function buildCacheKey(
  input: OgTemplateInput,
  siteName: string,
  siteDesc: string,
  styleDigest: string,
): string {
  if (!input.discoverable) {
    return `fallback\u001f${styleDigest}\u001f${siteName}\u001f${siteDesc}`;
  }
  if (input.kind === "series") {
    return [
      "series",
      styleDigest,
      input.versionTag || "",
      input.title,
      input.summary || "",
      input.publishedCount || 0,
      siteName,
      siteDesc,
    ].join("\u001f");
  }
  return [
    input.kind,
    styleDigest,
    input.versionTag || "",
    input.title,
    input.summary || "",
    input.category || "",
    Array.isArray(input.tags) ? input.tags.join(",") : "",
    input.author || "",
    siteName,
    siteDesc,
  ].join("\u001f");
}

async function renderLayersToBuffer(
  fontPath: string,
  templateKind: "post" | "work" | "series" | "fallback",
  theme: ResolvedShareTheme,
  layers: TextLayerSpec[],
): Promise<Buffer> {
  const renderedLayers = await Promise.all(
    layers.map((spec) => renderTextLayer(fontPath, spec)),
  );
  const compositeItems = renderedLayers.filter(
    (item): item is OverlayOptions => item !== null,
  );
  const bgSvg = buildBackdropSvg(templateKind, theme);
  const base = sharp(bgSvg)
    .resize(OG_WIDTH, OG_HEIGHT)
    .timeout({ seconds: SHARP_TIMEOUT_SECONDS });

  if (compositeItems.length > 0) {
    base.composite(compositeItems);
  }

  return await base.png({ compressionLevel: 9 }).toBuffer();
}

function buildFallbackLayers(
  siteName: string,
  siteDesc: string,
  theme: ResolvedShareTheme,
): TextLayerSpec[] {
  const accentText = resolveOgAccentText(theme);
  const layers: TextLayerSpec[] = [
    {
      markup: `<span foreground="${accentText}" size="18pt" weight="bold">SITE</span>`,
      left: 112,
      top: 158,
      width: 960,
      maxHeight: 40,
    },
    {
      markup: `<span foreground="${theme.palette.ink}" size="50pt" weight="bold">${escapePango(siteName)}</span>`,
      left: 112,
      top: 220,
      width: 960,
      maxHeight: 160,
    },
  ];
  if (siteDesc) {
    layers.push({
      markup: `<span foreground="${theme.palette.inkSecondary}" size="24pt">${escapePango(siteDesc)}</span>`,
      left: 112,
      top: 392,
      width: 960,
      maxHeight: 110,
    });
  }
  return layers;
}

async function renderFallbackIndependent(
  rawSiteName = "VanBlog",
  rawSiteDesc = "",
  styleConfig?: StyleConfigV1,
): Promise<Buffer> {
  try {
    const { fontPath } = resolveOgFontAssets();
    const siteName = resolveRenderableText(rawSiteName, "VanBlog", 48) || "VanBlog";
    const siteDesc = resolveRenderableText(rawSiteDesc, "Personal Blog", 90);
    const styleDigest = getStyleThemeDigest(styleConfig);
    const cacheKey = `fallback\u001f${styleDigest}\u001f${siteName}\u001f${siteDesc}`;
    const cached = getCachedBufferFrom(fallbackCache, cacheKey);
    if (cached) {
      return cached;
    }
    const existingFlight = fallbackInFlight.get(cacheKey);
    if (existingFlight) {
      return await existingFlight;
    }

    const theme = buildShareThemeFromStyleConfig(styleConfig, "auto");
    const promise = (async () => {
      try {
        const buf = await renderLayersToBuffer(
          fontPath,
          "fallback",
          theme,
          buildFallbackLayers(siteName, siteDesc, theme),
        );
        setCachedBufferIn(fallbackCache, MAX_FALLBACK_CACHE_ENTRIES, cacheKey, buf);
        return buf;
      } catch {
        return buildEmergencyMinimalPng();
      } finally {
        fallbackInFlight.delete(cacheKey);
      }
    })();

    fallbackInFlight.set(cacheKey, promise);
    return await promise;
  } catch {
    return buildEmergencyMinimalPng();
  }
}

async function composeOgPng(input: OgTemplateInput): Promise<Buffer> {
  if (!input.discoverable) {
    return await renderFallbackIndependent(input.siteName, input.siteDesc, input.styleConfig);
  }

  const { fontPath } = resolveOgFontAssets();
  const siteName = resolveRenderableText(input.siteName, "VanBlog", 48) || "VanBlog";
  const siteDesc = resolveRenderableText(input.siteDesc, "Personal Blog", 90);
  const styleDigest = getStyleThemeDigest(input.styleConfig);
  const cacheKey = buildCacheKey(input, siteName, siteDesc, styleDigest);
  const cached = getCachedBufferFrom(pngCache, cacheKey);
  if (cached) {
    return cached;
  }
  const existingFlight = inFlightRenders.get(cacheKey);
  if (existingFlight) {
    return await existingFlight;
  }

  const theme = buildShareThemeFromStyleConfig(input.styleConfig, "auto");
  const accentText = resolveOgAccentText(theme);
  const layers: TextLayerSpec[] = [];
  let templateKind: "post" | "work" | "series" | "fallback" = "fallback";

  if (input.kind === "work") {
    templateKind = "work";
    const title = resolveRenderableText(input.title, siteName, 84) || siteName;
    const summary = resolveRenderableText(input.summary, "", 135);
    const tags = (Array.isArray(input.tags) ? input.tags : [])
      .map((tag) => resolveRenderableText(tag, "", 22))
      .filter(Boolean)
      .slice(0, 3);
    const footerParts = [siteName];
    const author = resolveRenderableText(input.author, "", 32);
    if (author) {
      footerParts.push(author);
    }

    layers.push({
      markup: `<span foreground="${accentText}" size="18pt" weight="bold">HTML WORK</span>`,
      left: 96,
      top: 90,
      width: 780,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="${theme.palette.ink}" size="40pt" weight="bold">${escapePango(title)}</span>`,
      left: 96,
      top: 148,
      width: 780,
      maxHeight: 180,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="${theme.palette.inkSecondary}" size="21pt">${escapePango(summary)}</span>`,
        left: 96,
        top: 338,
        width: 780,
        maxHeight: 110,
      });
    }
    if (tags.length > 0) {
      layers.push({
        markup: `<span foreground="${accentText}" size="17pt">${escapePango(tags.map((t) => `#${t}`).join("   "))}</span>`,
        left: 96,
        top: 454,
        width: 980,
        maxHeight: 38,
      });
    }
    layers.push({
      markup: `<span foreground="${theme.palette.inkMuted}" size="18pt">${escapePango(footerParts.join("  ·  "))}</span>`,
      left: 96,
      top: 526,
      width: 1000,
      maxHeight: 44,
    });
  } else if (input.kind === "series") {
    templateKind = "series";
    const title = resolveRenderableText(input.title, siteName, 84) || siteName;
    const summary = resolveRenderableText(input.summary, siteDesc, 135);
    const count = Math.max(1, Number(input.publishedCount || 1));

    layers.push({
      markup: `<span foreground="${accentText}" size="18pt" weight="bold">${escapePango(`专栏  ·  ${count} 篇`)}</span>`,
      left: 96,
      top: 100,
      width: 760,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="${theme.palette.ink}" size="42pt" weight="bold">${escapePango(title)}</span>`,
      left: 96,
      top: 164,
      width: 760,
      maxHeight: 185,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="${theme.palette.inkSecondary}" size="21pt">${escapePango(summary)}</span>`,
        left: 96,
        top: 364,
        width: 760,
        maxHeight: 110,
      });
    }
    layers.push({
      markup: `<span foreground="${theme.palette.inkMuted}" size="18pt">${escapePango(siteName)}</span>`,
      left: 96,
      top: 522,
      width: 960,
      maxHeight: 44,
    });
  } else {
    templateKind = "post";
    const title = resolveRenderableText(input.title, siteName, 84) || siteName;
    const summary = resolveRenderableText(input.summary, siteDesc, 135);
    const category = resolveRenderableText(input.category, "", 32) || "Article";
    const tags = (Array.isArray(input.tags) ? input.tags : [])
      .map((tag) => resolveRenderableText(tag, "", 22))
      .filter(Boolean)
      .slice(0, 3);
    const author = resolveRenderableText(input.author, "", 32);
    const footerParts = [siteName];
    if (author) {
      footerParts.push(author);
    }

    layers.push({
      markup: `<span foreground="${accentText}" size="18pt" weight="bold">${escapePango(category)}</span>`,
      left: 96,
      top: 88,
      width: 980,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="${theme.palette.ink}" size="40pt" weight="bold">${escapePango(title)}</span>`,
      left: 96,
      top: 144,
      width: 980,
      maxHeight: 180,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="${theme.palette.inkSecondary}" size="21pt">${escapePango(summary)}</span>`,
        left: 96,
        top: 334,
        width: 980,
        maxHeight: 115,
      });
    }
    if (tags.length > 0) {
      layers.push({
        markup: `<span foreground="${accentText}" size="17pt">${escapePango(tags.map((t) => `#${t}`).join("   "))}</span>`,
        left: 96,
        top: 454,
        width: 980,
        maxHeight: 36,
      });
    }
    layers.push({
      markup: `<span foreground="${theme.palette.inkMuted}" size="18pt" weight="bold">${escapePango(footerParts.join("  ·  "))}</span>`,
      left: 96,
      top: 522,
      width: 980,
      maxHeight: 44,
    });
  }

  const renderPromise = (async () => {
    try {
      const buffer = await withRenderSemaphore(() =>
        renderLayersToBuffer(fontPath, templateKind, theme, layers),
      );
      setCachedBufferIn(pngCache, MAX_CACHE_ENTRIES, cacheKey, buffer);
      return buffer;
    } finally {
      inFlightRenders.delete(cacheKey);
    }
  })();

  inFlightRenders.set(cacheKey, renderPromise);
  return await renderPromise;
}

export async function renderOgPng(input: OgTemplateInput): Promise<Buffer> {
  return await composeOgPng(input);
}

export async function renderFallbackOgPng(
  siteName = "VanBlog",
  siteDesc = "",
  styleConfig?: StyleConfigV1,
): Promise<Buffer> {
  return await renderFallbackIndependent(siteName, siteDesc, styleConfig);
}
