const zhSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null;

const NON_WORD_TOKEN_RE = /^[\s\p{P}\p{S}]+$/u;
const HAS_CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/u;
const IDENTIFIER_SPLIT_RE = /[._/\-]+/;

function appendExpandedToken(rawToken: string, output: string[]) {
  const token = rawToken.trim().toLowerCase();
  if (!token || NON_WORD_TOKEN_RE.test(token)) {
    return;
  }

  output.push(token);

  // Split composite code identifiers (e.g. VANBLOG_SHARED_SECRET or next.config.js)
  // so both exact identifiers and constituent keywords match Postgres `simple` FTS.
  if (!HAS_CJK_RE.test(token) && IDENTIFIER_SPLIT_RE.test(token)) {
    const parts = token.split(IDENTIFIER_SPLIT_RE).filter((part) => part.length > 1);
    for (const part of parts) {
      if (part !== token) {
        output.push(part);
      }
    }
  }
}

/**
 * Tokenizes Chinese and English text into space-delimited lowercase tokens using
 * Node 22's built-in `Intl.Segmenter('zh-CN', { granularity: 'word' })`.
 */
export function tokenizeSearchText(input: string): string {
  const normalized = String(input || '').trim();
  if (!normalized) {
    return '';
  }

  const tokens: string[] = [];
  if (zhSegmenter) {
    for (const segment of zhSegmenter.segment(normalized)) {
      const piece = segment.segment.trim();
      if (!piece || NON_WORD_TOKEN_RE.test(piece)) {
        continue;
      }
      if (!segment.isWordLike && !HAS_CJK_RE.test(piece) && !/[a-zA-Z0-9]/.test(piece)) {
        continue;
      }
      appendExpandedToken(piece, tokens);
    }
  } else {
    for (const part of normalized.split(/\s+/)) {
      appendExpandedToken(part, tokens);
    }
  }

  return tokens.join(' ');
}

/**
 * Extracts unique meaningful query terms for PostgreSQL full-text matching and
 * snippet highlighting.
 */
export function extractSearchQueryTerms(query: string, maxTerms = 16): string[] {
  const normalized = String(query || '').trim();
  if (!normalized) {
    return [];
  }

  const seen = new Set<string>();
  const terms: string[] = [];
  const pushTerm = (candidate: string) => {
    const clean = candidate.trim().toLowerCase();
    if (!clean || NON_WORD_TOKEN_RE.test(clean) || seen.has(clean)) {
      return;
    }
    seen.add(clean);
    terms.push(clean);
  };

  if (zhSegmenter) {
    for (const segment of zhSegmenter.segment(normalized)) {
      if (terms.length >= maxTerms) {
        break;
      }
      const piece = segment.segment.trim();
      if (!piece || NON_WORD_TOKEN_RE.test(piece)) {
        continue;
      }
      if (!segment.isWordLike && !HAS_CJK_RE.test(piece) && !/[a-zA-Z0-9]/.test(piece)) {
        continue;
      }
      pushTerm(piece);
      if (!HAS_CJK_RE.test(piece) && IDENTIFIER_SPLIT_RE.test(piece)) {
        for (const subPart of piece.split(IDENTIFIER_SPLIT_RE)) {
          if (terms.length >= maxTerms) break;
          if (subPart.length > 1) {
            pushTerm(subPart);
          }
        }
      }
    }
  } else {
    for (const part of normalized.split(/\s+/)) {
      if (terms.length >= maxTerms) break;
      pushTerm(part);
    }
  }

  return terms;
}

/**
 * Normalizes a query into whitespace-joined pre-segmented tokens for PostgreSQL `simple` tsquery.
 */
export function normalizeQueryForTsQuery(query: string): string {
  const tokenized = tokenizeSearchText(query);
  if (!tokenized) {
    return '';
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const token of tokenized.split(/\s+/)) {
    if (!token || seen.has(token)) {
      continue;
    }
    seen.add(token);
    deduped.push(token);
    if (deduped.length >= 24) {
      break;
    }
  }
  return deduped.join(' ');
}
