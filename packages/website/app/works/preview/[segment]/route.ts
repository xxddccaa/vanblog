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
  // Next already decodes dynamic route params; validate the decoded single segment as-is.
  const candidate = raw.trim();
  if (!candidate || candidate.length > MAX_SEGMENT_LENGTH) {
    return null;
  }
  if (/[\u0000-\u001f\u007f/\\?#]/.test(candidate)) {
    return null;
  }
  if (/^\.+$/.test(candidate)) {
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
    // Preview must bypass Next's data cache so public-to-private changes fail closed.
    const result = await getArticleByIdOrPathname(segment, { cache: "no-store" });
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
