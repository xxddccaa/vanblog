import React from "react";
import styles from "../../styles/directory.module.css";

export interface SeriesFallbackCoverProps {
  ordinal: number;
  testId?: string;
}

export default function SeriesFallbackCover({ ordinal, testId }: SeriesFallbackCoverProps) {
  const safeOrdinal = Number.isFinite(ordinal) ? Math.max(1, Math.trunc(ordinal)) : 1;
  const label = String(safeOrdinal).padStart(2, "0");

  return (
    <div
      className={`relative flex h-full w-full flex-col justify-between overflow-hidden p-2 sm:p-2.5 ${styles.seriesFallbackCover}`}
      aria-hidden="true"
      data-testid={testId}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1.5 ${styles.seriesSpine}`} />
      <span aria-hidden="true" className={`absolute inset-0 opacity-60 ${styles.seriesSlashes}`} />
      <span className="relative font-vb-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-vb-ink-muted">
        SERIES
      </span>
      <span className="relative self-end font-vb-mono text-2xl font-semibold leading-none tracking-tight text-vb-ink/85 tabular-nums sm:text-[26px]">
        {label}
      </span>
    </div>
  );
}
