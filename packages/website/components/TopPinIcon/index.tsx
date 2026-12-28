import React from "react";

export default function TopPinIcon({ inline = false }: { inline?: boolean } = {}) {
  const positionClass = inline
    ? "mr-2 shrink-0 align-[1px]"
    : "absolute left-4 top-2.5 z-10";
  return (
    <span
      data-vb-pin-badge="true"
      className={`pointer-events-none ${positionClass} inline-flex select-none items-center rounded-vb-pill border border-vb-accent/[0.35] bg-vb-accent-soft px-2 py-0.5 text-[11px] font-semibold leading-none tracking-[0.08em] text-vb-accent`}
    >
      置顶
    </span>
  );
}
