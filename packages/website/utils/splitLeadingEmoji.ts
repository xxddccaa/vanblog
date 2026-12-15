// Match a leading emoji (including variation selectors and ZWJ sequences) followed by whitespace.
// Constructed via RegExp so TypeScript targets prior to ES6 still compile without TS1501.
const LEADING_EMOJI_PATTERN = new RegExp(
  '^((?:\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*)+)\\s+(.*)$',
  'u',
);

/** Splits leading emoji glyphs from a title so emoji font metrics stay isolated from text alignment. */
export function splitLeadingEmoji(title?: string): {
  emoji: string | null;
  text: string;
} {
  const normalized = String(title || '');
  const match = normalized.match(LEADING_EMOJI_PATTERN);
  if (!match || !match[2]) {
    return { emoji: null, text: normalized };
  }
  return { emoji: match[1], text: match[2] };
}
