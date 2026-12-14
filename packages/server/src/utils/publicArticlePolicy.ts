import type { Article } from 'src/scheme/article.schema';

const MAX_PUBLIC_IMAGE_URL_LENGTH = 2048;

/**
 * Normalizes an article's effective category list across legacy `category` and `categories[]`.
 */
export function extractArticleCategoryNames(article: Partial<Article> | any): string[] {
  const fromArray = Array.isArray(article?.categories)
    ? article.categories
        .map((item: unknown) => String(item || '').trim())
        .filter(Boolean)
    : [];
  if (fromArray.length > 0) {
    return Array.from(new Set(fromArray));
  }
  const primary = String(article?.category || '').trim();
  return primary ? [primary] : [];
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
        AND c.name = ANY(
          CASE
            WHEN cardinality(${alias}.categories) > 0 THEN ${alias}.categories
            WHEN NULLIF(BTRIM(COALESCE(${alias}.category, '')), '') IS NOT NULL
              THEN ARRAY[${alias}.category]::text[]
            ELSE ARRAY[]::text[]
          END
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
  if (article.deleted || article.hidden || article.private || article.private_flag) {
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
