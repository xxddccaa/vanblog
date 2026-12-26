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
type SeriesCoverPalette = "indigo" | "emerald" | "amber" | "rose" | "teal" | "plum";
type SeriesCoverMotif = "arcs" | "grid" | "waves" | "facets";

const PALETTES: readonly SeriesCoverPalette[] = [
  "indigo",
  "emerald",
  "amber",
  "rose",
  "teal",
  "plum",
];

const MOTIFS: readonly SeriesCoverMotif[] = ["arcs", "grid", "waves", "facets"];

const PALETTE_SALT = 0x9e3779b9;
const MOTIF_SALT = 0x85ebca6b;
const HAN_CHARACTER_PATTERN = /\p{Script=Han}/u;
const UNICODE_NUMBER_PATTERN = /\p{N}/u;
const NON_LETTER_PATTERN = /[^\p{L}\p{M}]+/u;
const HAS_LETTER_PATTERN = /\p{L}/u;

function hashString(value: string, salt: number): number {
  let hash = (0x811c9dc5 ^ salt) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function getPalette(slug: string): SeriesCoverPalette {
  return PALETTES[hashString(slug, PALETTE_SALT) % PALETTES.length];
}

function getMotif(slug: string): SeriesCoverMotif {
  return MOTIFS[hashString(slug, MOTIF_SALT) % MOTIFS.length];
}

function getLatinMonogram(value: string): string {
  const tokens = String(value ?? "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/(^|[^\p{L}\p{M}])[\p{M}]+/gu, "$1")
    .split(NON_LETTER_PATTERN)
    .filter((token) => HAS_LETTER_PATTERN.test(token));

  if (tokens.length === 0) return "";

  const firstToken = Array.from(tokens[0]);
  if (tokens.length === 1) {
    return firstToken.slice(0, 2).join("").toUpperCase();
  }

  if (firstToken.length === 2 && /^\p{Lu}{2}$/u.test(tokens[0])) {
    return tokens[0];
  }

  return `${firstToken[0]}${Array.from(tokens[1])[0]}`.toUpperCase();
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

function getSlugLabel(slug: string): string {
  return String(slug ?? "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function getArticleCountLabel(articleCount?: number): string {
  if (typeof articleCount === "number" && Number.isFinite(articleCount)) {
    const safeCount = Math.trunc(articleCount);
    if (safeCount > 0) {
      return `${safeCount} 篇`;
    }
  }
  return "专栏合集";
}

function renderMotif(motif: SeriesCoverMotif) {
  switch (motif) {
    case "grid":
      return (
        <>
          <g stroke="currentColor" strokeWidth="0.8" opacity="0.72">
            <path d="M-12 30 L132 30 M-12 62 L132 62 M-12 94 L132 94 M-12 126 L132 126" />
            <path d="M26 -12 L26 172 M58 -12 L58 172 M90 -12 L90 172" />
            <path d="M-12 2 L130 144 M12 -12 L132 118" opacity="0.5" />
          </g>
          <g fill="currentColor">
            <circle cx="26" cy="30" r="2.1" />
            <circle cx="58" cy="30" r="2.1" />
            <circle cx="90" cy="30" r="2.1" />
            <circle cx="26" cy="62" r="2.1" />
            <circle cx="58" cy="62" r="2.1" />
            <circle cx="90" cy="62" r="2.1" />
            <circle cx="26" cy="94" r="2.1" />
            <circle cx="58" cy="94" r="2.1" />
            <circle cx="90" cy="94" r="2.1" />
            <circle cx="58" cy="126" r="2.1" />
            <circle cx="90" cy="126" r="2.1" />
          </g>
        </>
      );
    case "waves":
      return (
        <g stroke="currentColor" strokeWidth="1" strokeLinecap="round">
          <path d="M-14 30 C 14 12, 42 46, 72 30 S 116 12, 136 30" />
          <path d="M-14 54 C 14 36, 42 70, 72 54 S 116 36, 136 54" opacity="0.82" />
          <path d="M-14 78 C 14 60, 42 94, 72 78 S 116 60, 136 78" opacity="0.66" />
          <path d="M-14 102 C 14 84, 42 118, 72 102 S 116 84, 136 102" opacity="0.5" />
          <path d="M-14 126 C 14 108, 42 142, 72 126 S 116 108, 136 126" opacity="0.36" />
        </g>
      );
    case "facets":
      return (
        <g stroke="currentColor" strokeWidth="1" strokeLinejoin="round">
          <path d="M-10 136 L48 18 L92 168 Z" fill="currentColor" fillOpacity="0.1" />
          <path d="M48 18 L134 76 L92 168 Z" fill="currentColor" fillOpacity="0.06" />
          <path d="M48 18 L134 76 L74 68 Z" fill="currentColor" fillOpacity="0.16" />
          <path d="M74 68 L134 76 L108 122 Z" fill="currentColor" fillOpacity="0.08" />
          <path d="M74 68 L108 122 L4 98 Z" opacity="0.76" />
          <path d="M48 18 L74 68 L4 98 Z" opacity="0.58" />
          <path d="M-10 136 L4 98 L108 122 Z" opacity="0.4" />
        </g>
      );
    case "arcs":
    default:
      return (
        <>
          <g stroke="currentColor" strokeWidth="1">
            <circle cx="96" cy="24" r="24" />
            <circle cx="96" cy="24" r="40" opacity="0.84" />
            <circle cx="96" cy="24" r="56" opacity="0.68" />
            <circle cx="96" cy="24" r="72" opacity="0.52" />
            <circle cx="96" cy="24" r="88" opacity="0.36" />
          </g>
          <circle cx="96" cy="24" r="3.4" fill="currentColor" />
          <path
            d="M-12 138 C 22 122, 56 146, 132 116"
            stroke="currentColor"
            strokeWidth="0.9"
            strokeDasharray="2 5"
            opacity="0.7"
          />
        </>
      );
  }
}

export default function SeriesFallbackCover({
  title,
  slug,
  articleCount,
  variant = "list",
  testId,
}: SeriesFallbackCoverProps) {
  const safeTitle = typeof title === "string" ? title : "";
  const safeSlug = typeof slug === "string" ? slug : "";
  const palette = getPalette(safeSlug);
  const motif = getMotif(safeSlug);
  const resolvedVariant: SeriesCoverVariant = variant === "detail" ? "detail" : "list";
  const monogram = getMonogram(safeTitle);
  const slugLabel = getSlugLabel(safeSlug) || "专栏合集";
  const slugMark = getLatinMonogram(safeSlug);
  const countLabel = getArticleCountLabel(articleCount);

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden ${styles.seriesFallbackCover}`}
      data-palette={palette}
      data-motif={motif}
      data-variant={resolvedVariant}
      data-testid={testId}
      aria-hidden="true"
    >
      <span aria-hidden="true" className={styles.seriesSpine} />
      <span aria-hidden="true" className={styles.seriesBinding} />
      <span aria-hidden="true" className={styles.seriesMotif}>
        <svg
          aria-hidden="true"
          viewBox="0 0 120 160"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          className="h-full w-full"
        >
          {renderMotif(motif)}
        </svg>
      </span>

      {resolvedVariant === "detail" ? (
        <div className="relative z-10 flex h-full w-full flex-col justify-between p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className={`h-px w-5 shrink-0 ${styles.seriesRule}`} />
            <span
              className={`truncate font-vb-mono text-[8px] font-semibold uppercase leading-none tracking-[0.24em] ${styles.seriesMeta}`}
            >
              {slugMark || "专栏"}
            </span>
          </div>
          <span
            className={`line-clamp-3 [overflow-wrap:anywhere] font-vb-heading text-[15px] font-semibold leading-snug tracking-tight sm:text-base ${styles.seriesTitle}`}
          >
            {safeTitle || "专栏合集"}
          </span>
          <div className="flex flex-col gap-2">
            <span aria-hidden="true" className={`h-px w-full ${styles.seriesRule}`} />
            <span
              className={`self-start rounded-full border px-2 py-0.5 font-vb-mono text-[9px] font-semibold leading-none tracking-[0.08em] tabular-nums ${styles.seriesCountBadge}`}
            >
              {countLabel}
            </span>
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex h-full w-full flex-col items-center justify-between p-2 pt-2.5 text-center sm:p-2.5 sm:pt-3">
          <span aria-hidden="true" className={`h-[2px] w-6 rounded-full ${styles.seriesAccentBar}`} />
          <span
            data-monogram={monogram}
            className={`w-full truncate font-vb-heading text-[22px] font-semibold leading-none tracking-[-0.02em] sm:text-[25px] ${styles.seriesMonogram}`}
          >
            {monogram}
          </span>
          <span
            className={`w-full truncate font-vb-mono text-[7px] font-semibold uppercase leading-none tracking-[0.16em] ${styles.seriesCaption}`}
          >
            {slugLabel}
          </span>
        </div>
      )}
    </div>
  );
}
