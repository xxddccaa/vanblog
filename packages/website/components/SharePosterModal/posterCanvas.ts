import { generateQrMatrix } from "../../utils/qrCode";
import {
  buildShareThemeFromStyleConfig,
  hexWithAlpha,
  mixHexColors,
  resolveContrastSafeColor,
  type ResolvedShareTheme,
} from "../../utils/shareTheme";
import { waitForPosterFonts } from "./posterTheme";

export type SharePosterTemplateId = "editorial-light" | "poster-vertical" | "tech-dark";

export interface PosterTemplateDefinition {
  id: SharePosterTemplateId;
  label: string;
  width: number;
  height: number;
}

export const POSTER_TEMPLATES: PosterTemplateDefinition[] = [
  { id: "editorial-light", label: "横版刊头", width: 1200, height: 630 },
  { id: "poster-vertical", label: "竖版海报", width: 900, height: 1350 },
  { id: "tech-dark", label: "结构封面", width: 1200, height: 720 },
];

export interface SharePosterOptions {
  templateId: SharePosterTemplateId;
  title: string;
  summary: string;
  category?: string;
  tags?: string[];
  author?: string;
  dateLabel?: string;
  siteName: string;
  shareUrl: string;
  isHtmlWork?: boolean;
  theme?: ResolvedShareTheme;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return [];
  }
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = `${current}${ch}`;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) {
        break;
      }
    } else {
      current = next;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && cleaned.length > lines.join("").length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (radius === 0) {
    ctx.rect(x, y, w, h);
    ctx.closePath();
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function cardRadius(theme: ResolvedShareTheme, factor = 1.25, max = 28): number {
  if (theme.motif === "editorial") {
    return 0;
  }
  return Math.min(max, Math.max(8, Math.round(theme.radius.lg * factor)));
}

function innerRadius(theme: ResolvedShareTheme, fallback = 14): number {
  if (theme.motif === "editorial") {
    return 0;
  }
  return Math.min(18, Math.max(6, Math.round(theme.radius.md || fallback)));
}

function resolveAccentTextOnSurface(theme: ResolvedShareTheme): string {
  return resolveContrastSafeColor(
    theme.palette.accent,
    theme.palette.surface,
    4.5,
    "#f8fafc",
    "#0f172a",
  );
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: ResolvedShareTheme,
): void {
  const { palette, mode, motif } = theme;
  const bgStart = mixHexColors(palette.bg, palette.surfaceMuted, 0.48);
  const bgEnd = mixHexColors(palette.bg, palette.accentSoft, mode === "dark" ? 0.44 : 0.65);

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, bgStart);
  grad.addColorStop(0.55, palette.bg);
  grad.addColorStop(1, bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (motif === "grid") {
    ctx.strokeStyle = hexWithAlpha(palette.borderStrong, mode === "dark" ? 0.16 : 0.24);
    ctx.lineWidth = 1;
    const step = 40;
    for (let x = 0; x <= width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
      ctx.stroke();
    }
    return;
  }

  if (motif === "dots") {
    ctx.fillStyle = hexWithAlpha(palette.accent, mode === "dark" ? 0.22 : 0.16);
    const step = 28;
    for (let y = 14; y < height; y += step) {
      for (let x = 14; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const orb = ctx.createRadialGradient(
      width * 0.86,
      height * 0.14,
      0,
      width * 0.86,
      height * 0.14,
      Math.max(width, height) * 0.42,
    );
    orb.addColorStop(0, hexWithAlpha(palette.accent, mode === "dark" ? 0.2 : 0.12));
    orb.addColorStop(1, hexWithAlpha(palette.accent, 0));
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (motif === "editorial") {
    ctx.fillStyle = hexWithAlpha(palette.borderStrong, mode === "dark" ? 0.16 : 0.22);
    const step = 20;
    for (let y = 10; y < height; y += step) {
      for (let x = 10; x < width; x += step) {
        ctx.fillRect(x, y, 1.2, 1.2);
      }
    }
    ctx.strokeStyle = hexWithAlpha(palette.borderStrong, 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(20.5, 20.5, width - 41, height - 41);
    return;
  }

  const orbA = ctx.createRadialGradient(
    width * 0.85,
    height * 0.16,
    0,
    width * 0.85,
    height * 0.16,
    Math.max(width, height) * 0.48,
  );
  orbA.addColorStop(0, hexWithAlpha(palette.accent, mode === "dark" ? 0.26 : 0.16));
  orbA.addColorStop(1, hexWithAlpha(palette.accent, 0));
  ctx.fillStyle = orbA;
  ctx.fillRect(0, 0, width, height);

  const orbB = ctx.createRadialGradient(
    width * 0.14,
    height * 0.88,
    0,
    width * 0.14,
    height * 0.88,
    Math.max(width, height) * 0.42,
  );
  orbB.addColorStop(0, hexWithAlpha(palette.quoteBorder, mode === "dark" ? 0.2 : 0.12));
  orbB.addColorStop(1, hexWithAlpha(palette.quoteBorder, 0));
  ctx.fillStyle = orbB;
  ctx.fillRect(0, 0, width, height);
}

function drawSurfaceCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  theme: ResolvedShareTheme,
): void {
  const { palette, mode, elevation, motif } = theme;
  ctx.save();
  if (elevation !== "flat" && motif !== "editorial") {
    ctx.shadowColor =
      mode === "dark" ? "rgba(0, 0, 0, 0.42)" : hexWithAlpha(palette.ink, 0.08);
    ctx.shadowBlur = elevation === "floating" ? 36 : 18;
    ctx.shadowOffsetY = elevation === "floating" ? 14 : 6;
  }
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = hexWithAlpha(palette.surface, mode === "dark" ? 0.92 : 0.96);
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.strokeStyle = mode === "dark" ? palette.borderStrong : palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawPillBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    font: string;
    bg: string;
    stroke: string;
    fg: string;
    radius: number;
    height?: number;
    padX?: number;
  },
): number {
  const height = options.height ?? 34;
  const padX = options.padX ?? 16;
  ctx.save();
  ctx.font = options.font;
  const textWidth = Math.ceil(ctx.measureText(text).width);
  const pillWidth = textWidth + padX * 2;
  drawRoundedRect(ctx, x, y, pillWidth, height, Math.min(options.radius, height / 2));
  ctx.fillStyle = options.bg;
  ctx.fill();
  if (options.stroke) {
    ctx.strokeStyle = options.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = options.fg;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(text, x + padX, y + height / 2 + 0.5);
  ctx.restore();
  return pillWidth;
}

function drawTagChips(
  ctx: CanvasRenderingContext2D,
  tags: string[],
  startX: number,
  startY: number,
  maxWidth: number,
  theme: ResolvedShareTheme,
  maxRows = 2,
  fontSize = 18,
): number {
  if (tags.length === 0) {
    return startY;
  }
  const { palette, motif, radius, fonts } = theme;
  const height = fontSize + 18;
  const gapX = 12;
  const gapY = 12;
  const chipRadius = motif === "editorial" ? 0 : Math.min(radius.pill, height / 2);
  const font = `600 ${fontSize}px ${fonts.body}`;
  const fg = resolveContrastSafeColor(palette.accent, palette.accentSoft, 4.5, "#f8fafc", "#0f172a");
  const bg = motif === "editorial" ? palette.surfaceMuted : palette.accentSoft;
  const stroke =
    motif === "editorial"
      ? palette.borderStrong
      : hexWithAlpha(palette.accent, theme.mode === "dark" ? 0.34 : 0.22);

  let cursorX = startX;
  let cursorY = startY;
  let row = 1;

  ctx.save();
  ctx.font = font;
  for (const rawTag of tags) {
    const label = `#${String(rawTag).trim()}`;
    if (label === "#") {
      continue;
    }
    const width = Math.ceil(ctx.measureText(label).width) + 28;
    if (cursorX > startX && cursorX + width > startX + maxWidth) {
      if (row >= maxRows) {
        break;
      }
      row += 1;
      cursorX = startX;
      cursorY += height + gapY;
    }
    drawPillBadge(ctx, label, cursorX, cursorY, {
      font,
      bg,
      stroke,
      fg,
      radius: chipRadius,
      height,
      padX: 14,
    });
    cursorX += width + gapX;
  }
  ctx.restore();
  return cursorY + height;
}

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "square";
  const drawCorner = (cx: number, cy: number, dx: number, dy: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * len);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * len, cy);
    ctx.stroke();
  };
  drawCorner(x, y, 1, 1);
  drawCorner(x + w, y, -1, 1);
  drawCorner(x, y + h, 1, -1);
  drawCorner(x + w, y + h, -1, -1);
  ctx.restore();
}

function drawQrBlock(
  ctx: CanvasRenderingContext2D,
  shareUrl: string,
  x: number,
  y: number,
  boxSize: number,
  theme: ResolvedShareTheme,
): void {
  const matrix = generateQrMatrix(shareUrl);
  const quiet = 4;
  const totalModules = matrix.size + quiet * 2;
  const cellSize = Math.floor(boxSize / totalModules);
  const actualQrSize = cellSize * totalModules;
  const padOffset = Math.floor((boxSize - actualQrSize) / 2);
  const radius = innerRadius(theme, 12);

  drawRoundedRect(ctx, x, y, boxSize, boxSize, radius);
  ctx.fillStyle = theme.qr.bg;
  ctx.fill();
  ctx.strokeStyle = theme.palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = theme.qr.fg;
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (matrix.modules[r][c]) {
        ctx.fillRect(
          x + padOffset + (c + quiet) * cellSize,
          y + padOffset + (r + quiet) * cellSize,
          cellSize,
          cellSize,
        );
      }
    }
  }
}

function renderEditorialHorizontal(
  ctx: CanvasRenderingContext2D,
  opts: SharePosterOptions,
  theme: ResolvedShareTheme,
): void {
  const width = 1200;
  const height = 630;
  const { palette, motif, fonts, radius } = theme;
  const accentText = resolveAccentTextOnSurface(theme);
  const cardX = 44;
  const cardY = 42;
  const cardW = width - 88;
  const cardH = height - 84;
  const cRadius = cardRadius(theme, 1.3, 28);

  drawBackdrop(ctx, width, height, theme);
  drawSurfaceCard(ctx, cardX, cardY, cardW, cardH, cRadius, theme);

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cRadius);
  ctx.clip();
  if (motif === "editorial") {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cardX, cardY, cardW, 4);
    ctx.fillStyle = palette.borderStrong;
    ctx.fillRect(cardX, cardY + 10, cardW, 1);
  } else {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cardX, cardY, 10, cardH);
  }
  ctx.restore();

  const badge = opts.isHtmlWork ? "HTML WORK" : opts.category || "Article";
  const badgeBg = motif === "editorial" ? palette.surfaceMuted : palette.accentSoft;
  const badgeFg = motif === "editorial" ? accentText : resolveContrastSafeColor(palette.accent, badgeBg, 4.5);
  drawPillBadge(ctx, badge, 96, 90, {
    font: `700 16px ${theme.typography === "mono-technical" ? fonts.mono : fonts.body}`,
    bg: badgeBg,
    stroke: motif === "editorial" ? palette.borderStrong : hexWithAlpha(palette.accent, 0.2),
    fg: badgeFg,
    radius: motif === "editorial" ? 0 : radius.pill,
    height: 32,
    padX: 14,
  });

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = palette.ink;
  ctx.font = `700 44px ${fonts.heading}`;
  const titleLines = wrapCanvasText(ctx, opts.title, 712, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 96, 190 + idx * 58);
  });

  const titleBottom = 190 + titleLines.length * 58;
  if (opts.summary) {
    const summaryY = Math.min(titleBottom + 16, 366);
    ctx.font = `400 22px ${fonts.body}`;
    const summaryLines = wrapCanvasText(ctx, opts.summary, 688, 3);
    if (summaryLines.length > 0) {
      ctx.fillStyle = palette.quoteBorder;
      ctx.fillRect(96, summaryY - 18, 3, summaryLines.length * 34 - 4);
      ctx.fillStyle = palette.inkSecondary;
      summaryLines.forEach((line, idx) => {
        ctx.fillText(line, 118, summaryY + idx * 34);
      });
    }
  }

  ctx.fillStyle = palette.border;
  ctx.fillRect(96, 492, 712, 1);

  const metaParts = [opts.siteName];
  if (opts.author) metaParts.push(opts.author);
  if (opts.dateLabel) metaParts.push(opts.dateLabel);
  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 19px ${fonts.body}`;
  ctx.fillText(metaParts.join("  ·  "), 96, 534);

  ctx.fillStyle = palette.border;
  ctx.fillRect(850, 96, 1, 438);

  const qrSize = 216;
  const qrX = 896;
  const qrY = 186;
  drawQrBlock(ctx, opts.shareUrl, qrX, qrY, qrSize, theme);

  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 16px ${fonts.body}`;
  ctx.textAlign = "center";
  ctx.fillText("扫码阅读", qrX + qrSize / 2, qrY + qrSize + 36);
  ctx.textAlign = "left";
}

function renderPosterVertical(
  ctx: CanvasRenderingContext2D,
  opts: SharePosterOptions,
  theme: ResolvedShareTheme,
): void {
  const width = 900;
  const height = 1350;
  const { palette, motif, mode, fonts } = theme;
  const cardX = 46;
  const cardY = 46;
  const cardW = width - 92;
  const cardH = height - 92;
  const cRadius = cardRadius(theme, 1.4, 28);
  const heroH = 264;

  drawBackdrop(ctx, width, height, theme);
  drawSurfaceCard(ctx, cardX, cardY, cardW, cardH, cRadius, theme);

  // Clipped hero header band
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cRadius);
  ctx.clip();

  const isEditorial = motif === "editorial";
  const heroBgStart = isEditorial
    ? palette.surfaceMuted
    : mode === "dark"
      ? mixHexColors(palette.surfaceElevated, palette.accent, 0.34)
      : mixHexColors(palette.accent, palette.surfaceElevated, 0.14);
  const heroBgEnd = isEditorial
    ? palette.surface
    : mode === "dark"
      ? mixHexColors(palette.bg, palette.accent, 0.2)
      : mixHexColors(palette.accent, palette.accentHover, 0.55);

  const heroGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + heroH);
  heroGrad.addColorStop(0, heroBgStart);
  heroGrad.addColorStop(1, heroBgEnd);
  ctx.fillStyle = heroGrad;
  ctx.fillRect(cardX, cardY, cardW, heroH);

  if (isEditorial) {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cardX, cardY, cardW, 5);
    ctx.fillStyle = palette.borderStrong;
    ctx.fillRect(cardX, cardY + 12, cardW, 1);
    ctx.fillRect(cardX, cardY + heroH - 1, cardW, 1);
  } else {
    ctx.strokeStyle = mode === "dark" ? hexWithAlpha(palette.accent, 0.28) : "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cardX + cardW - 60, cardY + 50, 140, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cardX + cardW - 60, cardY + 50, 210, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const heroMid = mixHexColors(heroBgStart, heroBgEnd, 0.5);
  const heroPrimary = isEditorial
    ? palette.ink
    : resolveContrastSafeColor("#ffffff", heroMid, 4.5, "#f8fafc", "#0f172a");
  const heroSecondary = isEditorial
    ? palette.inkMuted
    : hexWithAlpha(heroPrimary, 0.8);
  const heroAccent = isEditorial
    ? resolveAccentTextOnSurface(theme)
    : heroPrimary;

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = heroSecondary;
  ctx.font = `600 18px ${theme.typography === "mono-technical" ? fonts.mono : fonts.body}`;
  ctx.fillText(opts.siteName.toUpperCase(), 96, 122);

  if (opts.dateLabel) {
    ctx.textAlign = "right";
    ctx.fillStyle = heroSecondary;
    ctx.font = `500 18px ${fonts.body}`;
    ctx.fillText(opts.dateLabel, width - 96, 122);
    ctx.textAlign = "left";
  }

  const badge = opts.isHtmlWork ? "HTML WORK" : opts.category || "Article";
  ctx.fillStyle = heroAccent;
  ctx.font = `700 32px ${fonts.heading}`;
  ctx.fillText(badge, 96, 206);

  ctx.fillStyle = palette.ink;
  ctx.font = `700 48px ${fonts.heading}`;
  const titleLines = wrapCanvasText(ctx, opts.title, 708, 4);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 96, 392 + idx * 66);
  });

  const ruleY = 392 + titleLines.length * 66 + 10;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(96, ruleY, 56, 4);

  let contentEndY = ruleY + 24;
  if (opts.summary) {
    const bodyY = ruleY + 62;
    ctx.fillStyle = palette.inkSecondary;
    ctx.font = `400 25px ${fonts.body}`;
    const summaryLines = wrapCanvasText(ctx, opts.summary, 708, 6);
    summaryLines.forEach((line, idx) => {
      ctx.fillText(line, 96, bodyY + idx * 42);
    });
    contentEndY = bodyY + summaryLines.length * 42;
  }

  const tags = (opts.tags || []).slice(0, 4);
  if (tags.length > 0) {
    const tagY = Math.max(contentEndY + 28, 868);
    if (tagY < 968) {
      drawTagChips(ctx, tags, 96, tagY, 708, theme, 2, 19);
    }
  }

  const dividerY = 1018;
  if (isEditorial) {
    ctx.fillStyle = palette.borderStrong;
    ctx.fillRect(96, dividerY, 708, 1);
    ctx.fillStyle = palette.border;
    ctx.fillRect(96, dividerY + 6, 708, 1);
  } else {
    ctx.save();
    ctx.strokeStyle = palette.borderStrong;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(96, dividerY);
    ctx.lineTo(width - 96, dividerY);
    ctx.stroke();
    ctx.restore();

    const notchColor = mixHexColors(palette.bg, palette.accentSoft, mode === "dark" ? 0.35 : 0.52);
    ctx.fillStyle = notchColor;
    ctx.beginPath();
    ctx.arc(cardX, dividerY, 14, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cardX + cardW, dividerY, 14, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.fill();
  }

  drawQrBlock(ctx, opts.shareUrl, 96, 1054, 196, theme);
  ctx.fillStyle = palette.ink;
  ctx.font = `700 26px ${fonts.heading}`;
  ctx.fillText("扫码阅读", 326, 1138);
  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 20px ${fonts.body}`;
  ctx.fillText(
    [opts.author, opts.siteName].filter(Boolean).join("  ·  "),
    326,
    1182,
  );
}

function renderStructuredCover(
  ctx: CanvasRenderingContext2D,
  opts: SharePosterOptions,
  theme: ResolvedShareTheme,
): void {
  const width = 1200;
  const height = 720;
  const { palette, motif, typography, mode, fonts } = theme;
  const accentText = resolveAccentTextOnSurface(theme);
  const cardX = 48;
  const cardY = 48;
  const cardW = width - 96;
  const cardH = height - 96;
  const cRadius = cardRadius(theme, 1.25, 24);

  drawBackdrop(ctx, width, height, theme);
  drawSurfaceCard(ctx, cardX, cardY, cardW, cardH, cRadius, theme);

  if (motif === "editorial") {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cardX, cardY, cardW, 4);
  }

  // Top chrome strip adapts to typography personality
  const barY = cardY + 62;
  ctx.fillStyle = palette.border;
  ctx.fillRect(cardX, barY, cardW, 1);

  const kicker = opts.isHtmlWork
    ? typography === "mono-technical"
      ? "WORK // INTERACTIVE"
      : "HTML WORK"
    : typography === "mono-technical"
      ? `POST // ${opts.category || "NOTES"}`
      : opts.category || "Article";

  let kickerX = 96;
  if (typography === "mono-technical") {
    const dotColors = [palette.borderStrong, palette.accent, palette.borderStrong];
    dotColors.forEach((dotColor, idx) => {
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(96 + idx * 18, cardY + 31, 5, 0, Math.PI * 2);
      ctx.fill();
    });
    kickerX = 158;
  } else if (typography === "sans-editorial") {
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(98, cardY + 31, 4.5, 0, Math.PI * 2);
    ctx.fill();
    kickerX = 114;
  }

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = accentText;
  ctx.font = `700 17px ${typography === "mono-technical" ? fonts.mono : fonts.body}`;
  ctx.fillText(kicker, kickerX, cardY + 31);

  if (opts.dateLabel) {
    ctx.textAlign = "right";
    ctx.fillStyle = palette.inkMuted;
    ctx.font = `500 16px ${typography === "mono-technical" ? fonts.mono : fonts.body}`;
    ctx.fillText(opts.dateLabel, width - 96, cardY + 31);
    ctx.textAlign = "left";
  }

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.ink;
  ctx.font = `700 46px ${fonts.heading}`;
  const titleLines = wrapCanvasText(ctx, opts.title, 704, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 96, 198 + idx * 62);
  });

  let afterBodyY = 198 + titleLines.length * 62;
  if (opts.summary) {
    const summaryStart = afterBodyY + 18;
    ctx.fillStyle = palette.inkSecondary;
    ctx.font = `400 23px ${fonts.body}`;
    const summaryLines = wrapCanvasText(ctx, opts.summary, 704, 3);
    summaryLines.forEach((line, idx) => {
      ctx.fillText(line, 96, summaryStart + idx * 36);
    });
    afterBodyY = summaryStart + summaryLines.length * 36;
  }

  const tags = (opts.tags || []).slice(0, 3);
  if (tags.length > 0) {
    const tagY = Math.min(Math.max(afterBodyY + 26, 466), 492);
    drawTagChips(ctx, tags, 96, tagY, 704, theme, 1, 18);
  }

  ctx.fillStyle = palette.border;
  ctx.fillRect(96, 560, 704, 1);

  const footerParts = [opts.siteName];
  if (opts.author) footerParts.push(opts.author);
  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 19px ${fonts.body}`;
  ctx.fillText(footerParts.join("  ·  "), 96, 608);

  // Right QR dock panel
  const dockX = 856;
  const dockY = 196;
  const dockW = 244;
  const dockH = 294;
  drawRoundedRect(ctx, dockX, dockY, dockW, dockH, innerRadius(theme, 16));
  ctx.fillStyle = hexWithAlpha(palette.surfaceMuted, mode === "dark" ? 0.6 : 0.85);
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const qrSize = 196;
  const qrX = dockX + Math.floor((dockW - qrSize) / 2);
  const qrY = dockY + 24;
  drawQrBlock(ctx, opts.shareUrl, qrX, qrY, qrSize, theme);
  drawCornerBrackets(ctx, qrX - 8, qrY - 8, qrSize + 16, qrSize + 16, 16, palette.accent);

  ctx.fillStyle = palette.inkMuted;
  ctx.font = `500 16px ${fonts.body}`;
  ctx.textAlign = "center";
  ctx.fillText("扫码阅读", dockX + dockW / 2, dockY + dockH - 28);
  ctx.textAlign = "left";
}

export async function renderSharePosterBlob(options: SharePosterOptions): Promise<Blob> {
  const def =
    POSTER_TEMPLATES.find((t) => t.id === options.templateId) || POSTER_TEMPLATES[0];
  await waitForPosterFonts();
  const theme = options.theme || buildShareThemeFromStyleConfig(undefined, "auto");

  const canvas = document.createElement("canvas");
  canvas.width = def.width;
  canvas.height = def.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  if (def.id === "poster-vertical") {
    renderPosterVertical(ctx, options, theme);
  } else if (def.id === "tech-dark") {
    renderStructuredCover(ctx, options, theme);
  } else {
    renderEditorialHorizontal(ctx, options, theme);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to export share poster PNG"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}
