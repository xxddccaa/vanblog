import { BadRequestException } from '@nestjs/common';
import type { Article } from 'src/scheme/article.schema';

const MAX_PUBLIC_IMAGE_URL_LENGTH = 2048;
const MAX_ARTICLE_SUMMARY_LENGTH = 500;

/**
 * Normalizes an article's effective category list across legacy `category` and `categories[]`.
 */
export function extractArticleCategoryNames(article: Partial<Article> | any): string[] {
  const names = new Set<string>();
  if (Array.isArray(article?.categories)) {
    for (const item of article.categories) {
      const trimmed = String(item || '').trim();
      if (trimmed) {
        names.add(trimmed);
      }
    }
  }
  const primary = String(article?.category || '').trim();
  if (primary) {
    names.add(primary);
  }
  return Array.from(names);
}

/**
 * Returns the canonical SQL predicate identifying publicly discoverable articles.
 * Hidden URL-readable articles, private articles, password-protected articles,
 * soft-deleted articles, and articles inside any private category are excluded.
 */
export function buildPublicDiscoverableArticleSql(alias = 'a'): string {
  return `(
    ${alias}.deleted = FALSE
    AND ${alias}.hidden = FALSE
    AND ${alias}.private_flag = FALSE
    AND NULLIF(BTRIM(COALESCE(${alias}.password, '')), '') IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM vanblog_categories c
      WHERE c.private_flag = TRUE
        AND (
          c.name = ${alias}.category
          OR c.name = ANY(COALESCE(${alias}.categories, ARRAY[]::text[]))
        )
    )
  )`;
}

/**
 * Checks whether an article can be enumerated on public listings (series, works, reactions, OG).
 * Fails closed whenever category privacy state is unavailable or non-public attributes exist.
 */
export function isArticlePublicDiscoverable(
  article: any,
  privateCategoryNames: ReadonlySet<string> | null | undefined,
): boolean {
  if (!article || !privateCategoryNames) {
    return false;
  }
  if (
    article.deleted ||
    article.hidden ||
    article.private ||
    article.private_flag ||
    article.hasPassword ||
    article.privateCategory
  ) {
    return false;
  }
  const rawPassword = typeof article.password === 'string' ? article.password.trim() : '';
  if (rawPassword.length > 0) {
    return false;
  }
  const categories = extractArticleCategoryNames(article);
  return !categories.some((name) => privateCategoryNames.has(name));
}

/**
 * Accepts only site-managed `/static/...` paths or explicit `http(s)://` URLs within bounds.
 * Rejects control characters, protocol-relative URLs, `javascript:`, and inline `data:` payloads.
 */
export function sanitizePublicImageUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_PUBLIC_IMAGE_URL_LENGTH) {
    return null;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith('/static/')) {
    if (trimmed.startsWith('//') || trimmed.includes('\\')) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Validates optional coverImage on admin writes.
 * Null or whitespace clears to null; invalid URLs raise BadRequestException.
 */
export function normalizeOptionalCoverImage(rawUrl: unknown): string | null {
  if (rawUrl === null) {
    return null;
  }
  if (typeof rawUrl !== 'string') {
    throw new BadRequestException('coverImage must be a string URL or null');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  const sanitized = sanitizePublicImageUrl(trimmed);
  if (!sanitized) {
    throw new BadRequestException(
      'Invalid coverImage URL; expected a /static/... path or http(s):// URL under 2048 characters',
    );
  }
  return sanitized;
}

/**
 * Sanitizes optional summary text without throwing for storage/import compatibility.
 */
export function sanitizeArticleSummary(rawSummary: unknown): string | null {
  if (rawSummary === null || rawSummary === undefined) {
    return null;
  }
  const cleaned = String(rawSummary).replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    return null;
  }
  return cleaned.length > MAX_ARTICLE_SUMMARY_LENGTH
    ? cleaned.slice(0, MAX_ARTICLE_SUMMARY_LENGTH)
    : cleaned;
}

/**
 * Validates optional summary text on admin writes (trimmed plain text, max 500 chars).
 */
export function normalizeOptionalArticleSummary(rawSummary: unknown): string | null {
  if (rawSummary === null) {
    return null;
  }
  if (typeof rawSummary !== 'string') {
    throw new BadRequestException('summary must be a string or null');
  }
  const cleaned = rawSummary.replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    return null;
  }
  if (cleaned.length > MAX_ARTICLE_SUMMARY_LENGTH) {
    throw new BadRequestException(`summary cannot exceed ${MAX_ARTICLE_SUMMARY_LENGTH} characters`);
  }
  return cleaned;
}
