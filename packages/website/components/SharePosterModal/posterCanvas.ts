import { generateQrMatrix } from "../../utils/qrCode";

export type SharePosterTemplateId = "editorial-light" | "poster-vertical" | "tech-dark";

export interface PosterTemplateDefinition {
  id: SharePosterTemplateId;
  label: string;
  width: number;
  height: number;
}

export const POSTER_TEMPLATES: PosterTemplateDefinition[] = [
  { id: "editorial-light", label: "横版雅致", width: 1200, height: 630 },
  { id: "poster-vertical", label: "竖版海报", width: 900, height: 1350 },
  { id: "tech-dark", label: "暗夜科技", width: 1200, height: 720 },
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
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawQrBlock(
  ctx: CanvasRenderingContext2D,
  shareUrl: string,
  x: number,
  y: number,
  boxSize: number,
  bgColor: string,
  fgColor: string,
): void {
  const matrix = generateQrMatrix(shareUrl);
  const quiet = 4;
  const totalModules = matrix.size + quiet * 2;
  const cellSize = Math.floor(boxSize / totalModules);
  const actualQrSize = cellSize * totalModules;
  const padOffset = Math.floor((boxSize - actualQrSize) / 2);

  drawRoundedRect(ctx, x, y, boxSize, boxSize, 16);
  ctx.fillStyle = bgColor;
  ctx.fill();

  ctx.fillStyle = fgColor;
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

function renderEditorialLight(ctx: CanvasRenderingContext2D, opts: SharePosterOptions): void {
  const width = 1200;
  const height = 630;
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, "#f8fafc");
  grad.addColorStop(0.55, "#eef2ff");
  grad.addColorStop(1, "#e0e7ff");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  drawRoundedRect(ctx, 44, 42, width - 88, height - 84, 28);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.stroke();

  drawRoundedRect(ctx, 44, 42, 14, height - 84, 7);
  ctx.fillStyle = "#4f46e5";
  ctx.fill();

  const badge = opts.isHtmlWork
    ? "INTERACTIVE HTML WORK"
    : opts.category || "Article";
  ctx.fillStyle = "#4f46e5";
  ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(badge, 94, 108);

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 42px system-ui, -apple-system, sans-serif";
  const titleLines = wrapCanvasText(ctx, opts.title, 760, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 94, 174 + idx * 54);
  });

  if (opts.summary) {
    ctx.fillStyle = "#475569";
    ctx.font = "23px system-ui, -apple-system, sans-serif";
    const summaryStartY = 174 + titleLines.length * 54 + 26;
    const summaryLines = wrapCanvasText(ctx, opts.summary, 760, 3);
    summaryLines.forEach((line, idx) => {
      ctx.fillText(line, 94, summaryStartY + idx * 34);
    });
  }

  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(94, 494, 760, 1);

  const metaParts = [opts.siteName];
  if (opts.author) metaParts.push(opts.author);
  if (opts.dateLabel) metaParts.push(opts.dateLabel);
  ctx.fillStyle = "#334155";
  ctx.font = "600 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(metaParts.join("  ·  "), 94, 540);

  drawQrBlock(ctx, opts.shareUrl, 906, 176, 200, "#ffffff", "#0f172a");
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 906, 176, 200, 200, 16);
  ctx.stroke();

  ctx.fillStyle = "#64748b";
  ctx.font = "16px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("微信/相机扫码阅读全文", 1006, 408);
  ctx.textAlign = "left";
}

function renderPosterVertical(ctx: CanvasRenderingContext2D, opts: SharePosterOptions): void {
  const width = 900;
  const height = 1350;
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, "#eef2ff");
  grad.addColorStop(0.5, "#ffffff");
  grad.addColorStop(1, "#f8fafc");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  drawRoundedRect(ctx, 48, 48, width - 96, height - 96, 32);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#dbeafe";
  ctx.lineWidth = 2;
  ctx.stroke();

  drawRoundedRect(ctx, 48, 48, width - 96, 220, 32);
  const bannerGrad = ctx.createLinearGradient(48, 48, width - 48, 268);
  bannerGrad.addColorStop(0, "#312e81");
  bannerGrad.addColorStop(1, "#4f46e5");
  ctx.fillStyle = bannerGrad;
  ctx.fill();

  ctx.fillStyle = "#c7d2fe";
  ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(opts.siteName.toUpperCase(), 96, 118);

  const badge = opts.isHtmlWork ? "HTML WORK" : opts.category || "Article";
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 30px system-ui, -apple-system, sans-serif";
  ctx.fillText(badge, 96, 176);

  if (opts.dateLabel) {
    ctx.fillStyle = "#e0e7ff";
    ctx.font = "18px system-ui, -apple-system, sans-serif";
    ctx.fillText(opts.dateLabel, 96, 218);
  }

  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 46px system-ui, -apple-system, sans-serif";
  const titleLines = wrapCanvasText(ctx, opts.title, 708, 4);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 96, 360 + idx * 62);
  });

  const bodyY = 360 + titleLines.length * 62 + 32;
  if (opts.summary) {
    ctx.fillStyle = "#475569";
    ctx.font = "26px system-ui, -apple-system, sans-serif";
    const summaryLines = wrapCanvasText(ctx, opts.summary, 708, 7);
    summaryLines.forEach((line, idx) => {
      ctx.fillText(line, 96, bodyY + idx * 42);
    });
  }

  const tags = (opts.tags || []).slice(0, 4);
  if (tags.length > 0) {
    ctx.fillStyle = "#4f46e5";
    ctx.font = "600 22px system-ui, -apple-system, sans-serif";
    ctx.fillText(tags.map((t) => `#${t}`).join("   "), 96, 980);
  }

  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(96, 1020, 708, 2);

  drawQrBlock(ctx, opts.shareUrl, 96, 1054, 200, "#f8fafc", "#0f172a");
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
  ctx.fillText("长按识别或扫码阅读全文", 332, 1134);
  ctx.fillStyle = "#64748b";
  ctx.font = "19px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    [opts.author || opts.siteName, opts.siteName].filter(Boolean).join(" · "),
    332,
    1178,
  );
}

function renderTechDark(ctx: CanvasRenderingContext2D, opts: SharePosterOptions): void {
  const width = 1200;
  const height = 720;
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, "#050816");
  grad.addColorStop(0.55, "#0f172a");
  grad.addColorStop(1, "#1e1b4b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  drawRoundedRect(ctx, 48, 48, width - 96, height - 96, 28);
  ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
  ctx.fill();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "#22d3ee";
  ctx.font = "bold 20px ui-monospace, SFMono-Regular, Menlo, monospace";
  const badge = opts.isHtmlWork
    ? "WORK // INTERACTIVE"
    : `POST // ${opts.category || "TECH"}`;
  ctx.fillText(badge, 96, 118);

  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 44px system-ui, -apple-system, sans-serif";
  const titleLines = wrapCanvasText(ctx, opts.title, 740, 3);
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, 96, 184 + idx * 56);
  });

  if (opts.summary) {
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "23px system-ui, -apple-system, sans-serif";
    const summaryStart = 184 + titleLines.length * 56 + 26;
    const summaryLines = wrapCanvasText(ctx, opts.summary, 740, 3);
    summaryLines.forEach((line, idx) => {
      ctx.fillText(line, 96, summaryStart + idx * 36);
    });
  }

  const tags = (opts.tags || []).slice(0, 3);
  if (tags.length > 0) {
    ctx.fillStyle = "#a78bfa";
    ctx.font = "600 19px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(tags.map((t) => `#${t}`).join("  "), 96, 540);
  }

  ctx.fillStyle = "#94a3b8";
  ctx.font = "19px system-ui, -apple-system, sans-serif";
  const footer = [opts.siteName, opts.author, opts.dateLabel].filter(Boolean).join("  ·  ");
  ctx.fillText(footer, 96, 610);

  drawQrBlock(ctx, opts.shareUrl, 896, 200, 210, "#ffffff", "#0f172a");
  ctx.fillStyle = "#94a3b8";
  ctx.font = "16px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SCAN TO READ", 1001, 444);
  ctx.textAlign = "left";
}

export async function renderSharePosterBlob(options: SharePosterOptions): Promise<Blob> {
  const def =
    POSTER_TEMPLATES.find((t) => t.id === options.templateId) || POSTER_TEMPLATES[0];
  const canvas = document.createElement("canvas");
  canvas.width = def.width;
  canvas.height = def.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  if (def.id === "poster-vertical") {
    renderPosterVertical(ctx, options);
  } else if (def.id === "tech-dark") {
    renderTechDark(ctx, options);
  } else {
    renderEditorialLight(ctx, options);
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
