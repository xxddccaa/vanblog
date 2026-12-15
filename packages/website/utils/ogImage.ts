import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sharp, { type OverlayOptions } from "sharp";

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

function buildBackdropSvg(kind: "post" | "work" | "series" | "fallback"): Buffer {
  if (kind === "work") {
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#090d1a"/>
            <stop offset="55%" stop-color="#131936"/>
            <stop offset="100%" stop-color="#0b1f2e"/>
          </linearGradient>
          <radialGradient id="glowA" cx="85%" cy="18%" r="48%">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="glowB" cx="15%" cy="88%" r="45%">
            <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.26"/>
            <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0"/>
          </radialGradient>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#94a3b8" stroke-opacity="0.08" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#grid)"/>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#glowA)"/>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#glowB)"/>
        <rect x="44" y="42" width="1112" height="546" rx="26" fill="#0f172a" fill-opacity="0.72" stroke="#38bdf8" stroke-opacity="0.32" stroke-width="2"/>
        <circle cx="1010" cy="185" r="88" fill="none" stroke="#22d3ee" stroke-opacity="0.24" stroke-width="2"/>
        <circle cx="1010" cy="185" r="56" fill="#22d3ee" fill-opacity="0.1"/>
        <rect x="84" y="510" width="1032" height="1" fill="#334155" fill-opacity="0.8"/>
      </svg>`,
    );
  }

  if (kind === "series") {
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#071f1d"/>
            <stop offset="55%" stop-color="#0f2d2c"/>
            <stop offset="100%" stop-color="#172554"/>
          </linearGradient>
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        <circle cx="1080" cy="95" r="240" fill="#10b981" fill-opacity="0.12"/>
        <rect x="64" y="56" width="1072" height="518" rx="28" fill="#0f172a" fill-opacity="0.65" stroke="#34d399" stroke-opacity="0.35" stroke-width="2"/>
        <rect x="930" y="138" width="150" height="205" rx="14" fill="#1e293b" stroke="#34d399" stroke-opacity="0.3"/>
        <rect x="910" y="158" width="150" height="205" rx="14" fill="#0f172a" stroke="#6ee7b7" stroke-opacity="0.45"/>
        <rect x="88" y="492" width="1024" height="1" fill="#1e293b"/>
      </svg>`,
    );
  }

  if (kind === "fallback") {
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0f172a"/>
            <stop offset="50%" stop-color="#1e293b"/>
            <stop offset="100%" stop-color="#312e81"/>
          </linearGradient>
        </defs>
        <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
        <circle cx="990" cy="140" r="190" fill="#6366f1" fill-opacity="0.18"/>
        <circle cx="200" cy="540" r="170" fill="#38bdf8" fill-opacity="0.12"/>
        <rect x="68" y="64" width="1064" height="502" rx="28" fill="#0f172a" fill-opacity="0.58" stroke="#94a3b8" stroke-opacity="0.28" stroke-width="2"/>
        <rect x="112" y="116" width="56" height="8" rx="4" fill="#818cf8"/>
      </svg>`,
    );
  }

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f8fafc"/>
          <stop offset="55%" stop-color="#eef2ff"/>
          <stop offset="100%" stop-color="#e0e7ff"/>
        </linearGradient>
      </defs>
      <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bg)"/>
      <circle cx="1090" cy="80" r="240" fill="#6366f1" fill-opacity="0.12"/>
      <circle cx="110" cy="590" r="190" fill="#0ea5e9" fill-opacity="0.10"/>
      <rect x="44" y="42" width="1112" height="546" rx="28" fill="#ffffff" fill-opacity="0.94" stroke="#cbd5e1" stroke-width="1.5"/>
      <rect x="44" y="42" width="14" height="546" rx="7" fill="#4f46e5"/>
      <rect x="92" y="496" width="1016" height="1" fill="#e2e8f0"/>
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

function buildCacheKey(input: OgTemplateInput, siteName: string, siteDesc: string): string {
  if (!input.discoverable) {
    return `fallback\u001f${siteName}\u001f${siteDesc}`;
  }
  if (input.kind === "series") {
    return [
      "series",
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
  layers: TextLayerSpec[],
): Promise<Buffer> {
  const renderedLayers = await Promise.all(
    layers.map((spec) => renderTextLayer(fontPath, spec)),
  );
  const compositeItems = renderedLayers.filter(
    (item): item is OverlayOptions => item !== null,
  );
  const bgSvg = buildBackdropSvg(templateKind);
  const base = sharp(bgSvg)
    .resize(OG_WIDTH, OG_HEIGHT)
    .timeout({ seconds: SHARP_TIMEOUT_SECONDS });

  if (compositeItems.length > 0) {
    base.composite(compositeItems);
  }

  return await base.png({ compressionLevel: 9 }).toBuffer();
}

function buildFallbackLayers(siteName: string, siteDesc: string): TextLayerSpec[] {
  const layers: TextLayerSpec[] = [
    {
      markup: `<span foreground="#a5b4fc" size="20pt" weight="bold">VANBLOG SITE</span>`,
      left: 112,
      top: 146,
      width: 960,
      maxHeight: 40,
    },
    {
      markup: `<span foreground="#f8fafc" size="50pt" weight="bold">${escapePango(siteName)}</span>`,
      left: 112,
      top: 215,
      width: 960,
      maxHeight: 160,
    },
  ];
  if (siteDesc) {
    layers.push({
      markup: `<span foreground="#cbd5e1" size="24pt">${escapePango(siteDesc)}</span>`,
      left: 112,
      top: 390,
      width: 960,
      maxHeight: 110,
    });
  }
  return layers;
}

async function renderFallbackIndependent(
  rawSiteName = "VanBlog",
  rawSiteDesc = "",
): Promise<Buffer> {
  try {
    const { fontPath } = resolveOgFontAssets();
    const siteName = resolveRenderableText(rawSiteName, "VanBlog", 48) || "VanBlog";
    const siteDesc = resolveRenderableText(rawSiteDesc, "Personal Blog", 90);
    const cacheKey = `fallback\u001f${siteName}\u001f${siteDesc}`;
    const cached = getCachedBufferFrom(fallbackCache, cacheKey);
    if (cached) {
      return cached;
    }
    const existingFlight = fallbackInFlight.get(cacheKey);
    if (existingFlight) {
      return await existingFlight;
    }

    const promise = (async () => {
      try {
        const buf = await renderLayersToBuffer(
          fontPath,
          "fallback",
          buildFallbackLayers(siteName, siteDesc),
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
    return await renderFallbackIndependent(input.siteName, input.siteDesc);
  }

  const { fontPath } = resolveOgFontAssets();
  const siteName = resolveRenderableText(input.siteName, "VanBlog", 48) || "VanBlog";
  const siteDesc = resolveRenderableText(input.siteDesc, "Personal Blog", 90);
  const cacheKey = buildCacheKey(input, siteName, siteDesc);
  const cached = getCachedBufferFrom(pngCache, cacheKey);
  if (cached) {
    return cached;
  }
  const existingFlight = inFlightRenders.get(cacheKey);
  if (existingFlight) {
    return await existingFlight;
  }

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
      footerParts.push(`Author: ${author}`);
    }

    layers.push({
      markup: `<span foreground="#22d3ee" size="18pt" weight="bold">INTERACTIVE HTML WORK</span>`,
      left: 88,
      top: 84,
      width: 780,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="#f8fafc" size="40pt" weight="bold">${escapePango(title)}</span>`,
      left: 88,
      top: 142,
      width: 780,
      maxHeight: 180,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="#cbd5e1" size="21pt">${escapePango(summary)}</span>`,
        left: 88,
        top: 334,
        width: 920,
        maxHeight: 110,
      });
    }
    if (tags.length > 0) {
      layers.push({
        markup: `<span foreground="#a78bfa" size="17pt">${escapePango(tags.map((t) => `#${t}`).join("   "))}</span>`,
        left: 88,
        top: 462,
        width: 1000,
        maxHeight: 38,
      });
    }
    layers.push({
      markup: `<span foreground="#94a3b8" size="18pt">${escapePango(footerParts.join("  |  "))}</span>`,
      left: 88,
      top: 530,
      width: 1000,
      maxHeight: 44,
    });
  } else if (input.kind === "series") {
    templateKind = "series";
    const title = resolveRenderableText(input.title, siteName, 84) || siteName;
    const summary = resolveRenderableText(input.summary, siteDesc, 135);
    const count = Math.max(1, Number(input.publishedCount || 1));

    layers.push({
      markup: `<span foreground="#34d399" size="18pt" weight="bold">${escapePango(`专栏合集  ·  ${count} 篇章节`)}</span>`,
      left: 102,
      top: 100,
      width: 760,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="#f8fafc" size="42pt" weight="bold">${escapePango(title)}</span>`,
      left: 102,
      top: 164,
      width: 760,
      maxHeight: 185,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="#cbd5e1" size="21pt">${escapePango(summary)}</span>`,
        left: 102,
        top: 364,
        width: 760,
        maxHeight: 110,
      });
    }
    layers.push({
      markup: `<span foreground="#94a3b8" size="18pt">${escapePango(siteName)}</span>`,
      left: 102,
      top: 516,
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
      markup: `<span foreground="#4f46e5" size="18pt" weight="bold">${escapePango(category)}</span>`,
      left: 96,
      top: 84,
      width: 980,
      maxHeight: 40,
    });
    layers.push({
      markup: `<span foreground="#0f172a" size="40pt" weight="bold">${escapePango(title)}</span>`,
      left: 96,
      top: 140,
      width: 980,
      maxHeight: 180,
    });
    if (summary) {
      layers.push({
        markup: `<span foreground="#475569" size="21pt">${escapePango(summary)}</span>`,
        left: 96,
        top: 332,
        width: 980,
        maxHeight: 115,
      });
    }
    if (tags.length > 0) {
      layers.push({
        markup: `<span foreground="#6366f1" size="17pt">${escapePango(tags.map((t) => `#${t}`).join("   "))}</span>`,
        left: 96,
        top: 454,
        width: 980,
        maxHeight: 36,
      });
    }
    layers.push({
      markup: `<span foreground="#334155" size="18pt" weight="bold">${escapePango(footerParts.join("  ·  "))}</span>`,
      left: 96,
      top: 520,
      width: 980,
      maxHeight: 44,
    });
  }

  const renderPromise = (async () => {
    try {
      const buffer = await withRenderSemaphore(() =>
        renderLayersToBuffer(fontPath, templateKind, layers),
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
): Promise<Buffer> {
  return await renderFallbackIndependent(siteName, siteDesc);
}
