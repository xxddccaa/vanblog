import { NextResponse } from "next/server";
import { getArticleByIdOrPathname } from "../../../../api/getArticles";
import type { Article } from "../../../../types/article";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SEGMENT_LENGTH = 240;

const PREVIEW_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "private, no-store",
} as const;

function previewJson(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: PREVIEW_HEADERS });
}

function normalizeSegment(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SEGMENT_LENGTH) {
    return null;
  }
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return null;
  }
  const candidate = decoded.trim();
  if (!candidate || candidate.length > MAX_SEGMENT_LENGTH) {
    return null;
  }
  if (/[\u0000-\u001f\u007f/\\?#]/.test(candidate)) {
    return null;
  }
  if (candidate === "." || candidate === ".." || candidate.includes("..")) {
    return null;
  }
  return candidate;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ segment?: string | string[] }> },
) {
  let rawSegment: unknown;
  try {
    const resolved = await context?.params;
    rawSegment = Array.isArray(resolved?.segment)
      ? resolved?.segment[0]
      : resolved?.segment;
  } catch {
    return previewJson({ error: "Invalid preview segment" }, 400);
  }

  const segment = normalizeSegment(rawSegment);
  if (!segment) {
    return previewJson({ error: "Invalid preview segment" }, 400);
  }

  let article: Article | undefined;
  try {
    const result = await getArticleByIdOrPathname(segment);
    article = (result as { article?: Article } | undefined)?.article;
  } catch {
    return previewJson({ error: "Not found" }, 404);
  }

  if (
    !article ||
    article.contentFormat !== "html" ||
    article.private ||
    article.hidden ||
    typeof article.content !== "string"
  ) {
    return previewJson({ error: "Not found" }, 404);
  }

  return previewJson(
    {
      id: article.id,
      title: article.title,
      path: article.pathname || String(article.id ?? ""),
      content: article.content,
    },
    200,
  );
}
