import React from "react";
import styles from "../../styles/directory.module.css";

export interface SeriesFallbackCoverProps {
  title: string;
  slug: string;
  articleCount?: number;
  variant?: "list" | "detail";
  testId?: string;
}

type SeriesCoverVariant = "list" | "detail";

const HAN_CHARACTER_PATTERN = /\p{Script=Han}/u;
const UNICODE_NUMBER_PATTERN = /\p{N}/u;
const NON_LETTER_PATTERN = /[^\p{L}\p{M}]+/u;
const HAS_LETTER_PATTERN = /\p{L}/u;

function splitGraphemes(value: string): string[] {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }
  const clusters: string[] = [];
  for (const ch of Array.from(value)) {
    if (/\p{M}/u.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  return clusters;
}

function getLatinMonogram(value: string): string {
  const tokens = String(value ?? "")
    .normalize("NFC")
    // Keep combining marks attached to the preceding lowercase letter so NFD camelCase still splits.
    .replace(/(\p{Ll}\p{M}*)(\p{Lu})/gu, "$1 $2")
    .replace(/(^|[^\p{L}\p{M}])[\p{M}]+/gu, "$1")
    .split(NON_LETTER_PATTERN)
    .filter((token) => HAS_LETTER_PATTERN.test(token));

  if (tokens.length === 0) return "";

  const firstGraphemes = splitGraphemes(tokens[0]);
  if (tokens.length === 1) {
    return firstGraphemes.slice(0, 2).join("").toUpperCase();
  }

  if (firstGraphemes.length === 2 && /^\p{Lu}{2}$/u.test(tokens[0])) {
    return tokens[0];
  }

  return `${firstGraphemes[0]}${splitGraphemes(tokens[1])[0]}`.toUpperCase();
}

function getMonogram(title: string): string {
  const hanCharacters: string[] = [];
  for (const character of Array.from(String(title ?? ""))) {
    if (!HAN_CHARACTER_PATTERN.test(character) || UNICODE_NUMBER_PATTERN.test(character)) {
      continue;
    }
    hanCharacters.push(character);
    if (hanCharacters.length === 2) break;
  }
  if (hanCharacters.length > 0) {
    return hanCharacters.join("");
  }
  return getLatinMonogram(title) || "集";
}

function getArticleCountLabel(articleCount?: number): string {
  if (typeof articleCount === "number" && Number.isFinite(articleCount)) {
    return `${Math.max(0, Math.trunc(articleCount))} 篇`;
  }
  return "专栏合集";
}

export default function SeriesFallbackCover({
  title,
  articleCount,
  variant = "list",
  testId,
}: SeriesFallbackCoverProps) {
  const resolvedVariant: SeriesCoverVariant = variant === "detail" ? "detail" : "list";
  const monogram = getMonogram(title);
  const countLabel = getArticleCountLabel(articleCount);
  const monogramSizeClass = resolvedVariant === "detail" ? "text-xl sm:text-2xl" : "text-lg";

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden rounded-[inherit] border border-vb-border bg-vb-surface ${styles.seriesFallbackCover}`}
      data-variant={resolvedVariant}
      data-testid={testId}
      aria-hidden="true"
    >
      <span aria-hidden="true" className="relative z-10 h-[2px] w-full shrink-0 bg-vb-accent" />
      <svg
        aria-hidden="true"
        viewBox="0 0 120 160"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        className="pointer-events-none absolute inset-0 z-0 h-full w-full text-vb-accent opacity-[0.07]"
      >
        <g stroke="currentColor" strokeWidth="1">
          <circle cx="104" cy="34" r="28" />
          <circle cx="104" cy="34" r="46" />
          <circle cx="104" cy="34" r="64" />
          <path d="M12 128 H108 M12 140 H84" />
        </g>
      </svg>

      <div
        className={`relative z-10 flex min-h-0 w-full flex-1 flex-col items-start ${
          resolvedVariant === "detail" ? "p-3 sm:p-3.5" : "p-2"
        }`}
      >
        <div className="flex w-full flex-1 items-center">
          <span
            data-monogram={monogram}
            className={`max-w-full truncate font-vb-mono font-semibold leading-none text-vb-ink ${monogramSizeClass}`}
          >
            {monogram}
          </span>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-1.5">
          <span aria-hidden="true" className="h-px w-5 bg-vb-accent" />
          <span className="whitespace-nowrap font-vb-mono text-[11px] font-medium leading-none tabular-nums text-vb-ink-secondary">
            {countLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
