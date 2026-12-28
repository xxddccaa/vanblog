import React from "react";
import type { PublicWorkItem } from "../../api/works";
import styles from "../../styles/works-gallery.module.css";

export type WorkCraftArchetype =
  | "orbital"
  | "telemetry"
  | "bezier"
  | "chronograph"
  | "spectrum"
  | "algorithm"
  | "blueprint";

export type WorkCraftWork = Partial<PublicWorkItem> & {
  id?: number | string | null;
};

export interface WorkCraftArtworkProps {
  work: WorkCraftWork;
  variant?: string;
  className?: string;
}

const CRAFT_RULES: ReadonlyArray<{
  archetype: WorkCraftArchetype;
  keywords: readonly string[];
}> = [
  {
    archetype: "orbital",
    keywords: ["canvas", "物理", "粒子", "星轨", "引力", "webgl", "3d", "shader", "orbit", "gravity"],
  },
  {
    archetype: "telemetry",
    keywords: ["看板", "仪表盘", "数据", "指标", "图表", "dashboard", "chart", "metric", "pulse"],
  },
  {
    archetype: "bezier",
    keywords: ["贝塞尔", "缓动", "动画", "css", "bezier", "easing", "motion", "animation", "spring"],
  },
  {
    archetype: "chronograph",
    keywords: ["番茄", "倒计时", "时钟", "效率", "待办", "timer", "pomodoro", "clock", "focus", "todo"],
  },
  {
    archetype: "spectrum",
    keywords: [
      "配色",
      "色彩",
      "hsl",
      "rgb",
      "无障碍",
      "对比度",
      "设计系统",
      "palette",
      "color",
      "theme",
    ],
  },
  {
    archetype: "algorithm",
    keywords: [
      "排序",
      "算法",
      "可视化",
      "数据结构",
      "树",
      "图",
      "sort",
      "algo",
      "graph",
      "tree",
    ],
  },
  {
    archetype: "blueprint",
    keywords: ["dark-mode", "暗色", "测试", "html", "demo", "test", "原型"],
  },
];

const TOKEN = {
  bg: "var(--vb-color-bg, #f8fafc)",
  surface: "var(--vb-color-surface, #ffffff)",
  surfaceMuted: "var(--vb-color-surface-muted, #f1f5f9)",
  ink: "var(--vb-color-ink, #0f172a)",
  inkSecondary: "var(--vb-color-ink-secondary, #475569)",
  inkMuted: "var(--vb-color-ink-muted, #94a3b8)",
  borderStrong: "var(--vb-color-border-strong, #cbd5e1)",
  accent: "var(--vb-color-accent, #1772b4)",
  accentHover: "var(--vb-color-accent-hover, #14609a)",
} as const;

const fmt = (value: number) => (Math.round(value * 10) / 10).toString();
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const createRng = (seed: number) => {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

const collectWorkText = (work: WorkCraftWork): string =>
  [
    work.title,
    work.summary,
    work.category,
    ...(Array.isArray(work.categories) ? work.categories : []),
    ...(Array.isArray(work.tags) ? work.tags : []),
    work.path,
    work.pathname,
  ]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ")
    .toLowerCase();

export function resolveWorkCraftArchetype(work: WorkCraftWork): WorkCraftArchetype {
  const haystack = collectWorkText(work);
  for (const rule of CRAFT_RULES) {
    if (rule.keywords.some((keyword) => haystack.includes(keyword))) {
      return rule.archetype;
    }
  }
  return "blueprint";
}

export function computeWorkSeed(work: WorkCraftWork): number {
  const source = [
    work.id ?? "",
    work.title ?? "",
    work.summary ?? "",
    work.path ?? work.pathname ?? "",
    ...(Array.isArray(work.categories) ? work.categories : []),
    ...(Array.isArray(work.tags) ? work.tags : []),
  ].join("|");
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function renderOrbital(seed: number, gradientId: string) {
  const rng = createRng(seed);
  const tiltA = -26 + (rng() - 0.5) * 14;
  const tiltB = 18 + (rng() - 0.5) * 16;
  const tiltC = 58 + (rng() - 0.5) * 12;
  const phase = rng() * Math.PI * 2;
  const orbits = [
    { tilt: tiltA, rx: 236, ry: 74, dots: 3, accent: true },
    { tilt: tiltB, rx: 194, ry: 96, dots: 2, accent: false },
    { tilt: tiltC, rx: 148, ry: 52, dots: 2, accent: false },
  ];
  const stars = Array.from({ length: 10 }, (_, index) => {
    const angle = (index / 10) * Math.PI * 2 + phase;
    const radius = 286 + (rng() - 0.5) * 12;
    return {
      x: 320 + Math.cos(angle) * radius,
      y: 200 + Math.sin(angle) * radius * 0.68,
      r: 0.9 + rng() * 1.4,
    };
  });
  let dotSequence = 0;

  return (
    <g>
      <circle cx="320" cy="200" r="168" fill={`url(#${gradientId}-glow)`} />
      {stars.map((star, index) => (
        <circle
          key={`star-${index}`}
          cx={fmt(star.x)}
          cy={fmt(star.y)}
          r={fmt(star.r)}
          fill={TOKEN.inkMuted}
          opacity={fmt(0.22 + rng() * 0.3)}
        />
      ))}
      {orbits.map((orbit, orbitIndex) => (
        <g key={`orbit-${orbitIndex}`} transform={`rotate(${fmt(orbit.tilt)} 320 200)`}>
          <ellipse
            cx="320"
            cy="200"
            rx={orbit.rx}
            ry={orbit.ry}
            fill="none"
            stroke={orbit.accent ? TOKEN.accent : TOKEN.borderStrong}
            strokeWidth={orbit.accent ? "1.4" : "1"}
            strokeOpacity={orbit.accent ? "0.55" : "0.6"}
            strokeDasharray={orbitIndex === 2 ? "3 9" : undefined}
          />
          {Array.from({ length: orbit.dots }, (_, dotIndex) => {
            const angle =
              phase +
              dotSequence * 1.7 +
              dotIndex * ((Math.PI * 2) / Math.max(1, orbit.dots));
            dotSequence += 1;
            const x = 320 + Math.cos(angle) * orbit.rx;
            const y = 200 + Math.sin(angle) * orbit.ry;
            const dotRadius = dotIndex === 0 ? 5.5 : 3.4;
            return (
              <g key={`dot-${dotIndex}`}>
                <circle
                  cx={fmt(x)}
                  cy={fmt(y)}
                  r={fmt(dotRadius + 5)}
                  fill={dotIndex === 0 ? TOKEN.accent : TOKEN.surface}
                  opacity="0.16"
                />
                <circle
                  cx={fmt(x)}
                  cy={fmt(y)}
                  r={fmt(dotRadius)}
                  fill={dotIndex === 0 ? TOKEN.accent : TOKEN.surface}
                  stroke={dotIndex === 0 ? TOKEN.surface : TOKEN.accent}
                  strokeWidth="1.4"
                />
              </g>
            );
          })}
        </g>
      ))}
      <circle cx="320" cy="200" r="27" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="1.6" />
      <circle cx="320" cy="200" r="12" fill={TOKEN.accent} opacity="0.9" />
      <path d="M 300 191 A 27 27 0 0 1 341 190" fill="none" stroke={TOKEN.accent} strokeWidth="1" opacity="0.45" />
      <circle cx="337" cy="181" r="3.5" fill={TOKEN.accentHover} />
    </g>
  );
}

function renderTelemetry(seed: number, gradientId: string) {
  const rng = createRng(seed);
  const phase = rng() * Math.PI;
  const points = Array.from({ length: 9 }, (_, index) => {
    const x = 70 + index * 62.5;
    const baseline = 250 - index * 10;
    const wave = Math.sin(index * 0.85 + phase) * 38;
    const jitter = (rng() - 0.5) * 34;
    return { x, y: clamp(baseline - wave - jitter, 104, 304) };
  });
  const linePath = points.reduce((path, point, index) => {
    if (index === 0) {
      return `M ${fmt(point.x)} ${fmt(point.y)}`;
    }
    const previous = points[index - 1];
    const midpoint = (previous.x + point.x) / 2;
    return `${path} C ${fmt(midpoint)} ${fmt(previous.y)}, ${fmt(midpoint)} ${fmt(point.y)}, ${fmt(point.x)} ${fmt(point.y)}`;
  }, "");
  const peak = points.reduce((best, point) => (point.y < best.y ? point : best), points[0]);
  const areaPath = `${linePath} L ${fmt(points[points.length - 1].x)} 340 L ${fmt(points[0].x)} 340 Z`;
  const bars = Array.from({ length: 11 }, (_, index) => ({
    x: 84 + index * 45,
    height: 10 + rng() * 30,
  }));

  return (
    <g>
      {Array.from({ length: 6 }, (_, index) => (
        <line
          key={`grid-v-${index}`}
          x1={70 + index * 100}
          y1="70"
          x2={70 + index * 100}
          y2="340"
          stroke={TOKEN.borderStrong}
          strokeWidth="1"
          opacity="0.34"
        />
      ))}
      {Array.from({ length: 4 }, (_, index) => (
        <line
          key={`grid-h-${index}`}
          x1="70"
          y1={70 + index * 90}
          x2="570"
          y2={70 + index * 90}
          stroke={TOKEN.borderStrong}
          strokeWidth="1"
          opacity="0.34"
        />
      ))}
      {bars.map((bar, index) => (
        <rect
          key={`bar-${index}`}
          x={bar.x}
          y={fmt(340 - bar.height)}
          width="7"
          height={fmt(bar.height)}
          fill={index === 7 ? TOKEN.accent : TOKEN.inkMuted}
          opacity={index === 7 ? "0.45" : "0.24"}
        />
      ))}
      <path d={areaPath} fill={`url(#${gradientId}-area)`} />
      <path d={linePath} fill="none" stroke={TOKEN.accent} strokeWidth="2.6" strokeLinecap="round" />
      {points.map((point, index) => (
        <circle
          key={`point-${index}`}
          cx={fmt(point.x)}
          cy={fmt(point.y)}
          r="2.5"
          fill={TOKEN.surface}
          stroke={TOKEN.accent}
          strokeWidth="1.4"
        />
      ))}
      <line
        x1={fmt(peak.x)}
        y1="70"
        x2={fmt(peak.x)}
        y2="340"
        stroke={TOKEN.accent}
        strokeWidth="1"
        strokeDasharray="4 6"
        opacity="0.55"
      />
      <line
        x1="70"
        y1={fmt(peak.y)}
        x2="570"
        y2={fmt(peak.y)}
        stroke={TOKEN.accent}
        strokeWidth="1"
        strokeDasharray="4 6"
        opacity="0.55"
      />
      <circle cx={fmt(peak.x)} cy={fmt(peak.y)} r="11" fill="none" stroke={TOKEN.accent} strokeWidth="1.2" opacity="0.4" />
      <circle cx={fmt(peak.x)} cy={fmt(peak.y)} r="5" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="2.2" />
    </g>
  );
}

function renderBezier(seed: number) {
  const rng = createRng(seed);
  const p0 = { x: 80, y: 320 };
  const p3 = { x: 560, y: 80 };
  const p1 = { x: 152 + rng() * 48, y: 286 - rng() * 34 };
  const p2 = { x: 448 + rng() * 44, y: 126 - rng() * 28 };
  const sampleTs = [0.16 + rng() * 0.04, 0.34, 0.52, 0.7, 0.84 - rng() * 0.04];
  const cubic = (
    t: number,
    a: typeof p0,
    b: typeof p1,
    c: typeof p2,
    d: typeof p3,
  ) => {
    const inv = 1 - t;
    return {
      x: inv * inv * inv * a.x + 3 * inv * inv * t * b.x + 3 * inv * t * t * c.x + t * t * t * d.x,
      y: inv * inv * inv * a.y + 3 * inv * inv * t * b.y + 3 * inv * t * t * c.y + t * t * t * d.y,
    };
  };
  const samples = sampleTs.map((t) => cubic(t, p0, p1, p2, p3));

  return (
    <g>
      {Array.from({ length: 5 }, (_, index) => (
        <g key={`grid-${index}`}>
          <line x1={80 + index * 120} y1="80" x2={80 + index * 120} y2="320" stroke={TOKEN.borderStrong} strokeWidth="1" opacity="0.2" />
          <line x1="80" y1={80 + index * 60} x2="560" y2={80 + index * 60} stroke={TOKEN.borderStrong} strokeWidth="1" opacity="0.2" />
        </g>
      ))}
      <line x1="80" y1="320" x2="560" y2="320" stroke={TOKEN.inkMuted} strokeWidth="1.2" opacity="0.65" />
      <line x1="80" y1="320" x2="80" y2="80" stroke={TOKEN.inkMuted} strokeWidth="1.2" opacity="0.65" />
      {Array.from({ length: 9 }, (_, index) => (
        <g key={`tick-${index}`}>
          <line x1={80 + (index + 1) * 48} y1="316" x2={80 + (index + 1) * 48} y2="324" stroke={TOKEN.inkMuted} strokeWidth="1" opacity="0.55" />
          <line x1="76" y1={320 - (index + 1) * 24} x2="84" y2={320 - (index + 1) * 24} stroke={TOKEN.inkMuted} strokeWidth="1" opacity="0.55" />
        </g>
      ))}
      <line x1="80" y1="320" x2="560" y2="80" stroke={TOKEN.inkMuted} strokeWidth="1" strokeDasharray="3 8" opacity="0.55" />
      <line x1={fmt(p0.x)} y1={fmt(p0.y)} x2={fmt(p1.x)} y2={fmt(p1.y)} stroke={TOKEN.accent} strokeWidth="1" strokeDasharray="4 5" opacity="0.55" />
      <line x1={fmt(p3.x)} y1={fmt(p3.y)} x2={fmt(p2.x)} y2={fmt(p2.y)} stroke={TOKEN.accent} strokeWidth="1" strokeDasharray="4 5" opacity="0.55" />
      <path
        d={`M ${fmt(p0.x)} ${fmt(p0.y)} C ${fmt(p1.x)} ${fmt(p1.y)}, ${fmt(p2.x)} ${fmt(p2.y)}, ${fmt(p3.x)} ${fmt(p3.y)}`}
        fill="none"
        stroke={TOKEN.accent}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <circle cx={fmt(p1.x)} cy={fmt(p1.y)} r="5.5" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="1.8" />
      <circle cx={fmt(p2.x)} cy={fmt(p2.y)} r="5.5" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="1.8" />
      <rect x={fmt(p0.x - 5)} y={fmt(p0.y - 5)} width="10" height="10" fill={TOKEN.ink} />
      <rect x={fmt(p3.x - 5)} y={fmt(p3.y - 5)} width="10" height="10" fill={TOKEN.accent} />
      {samples.map((point, index) => (
        <circle
          key={`sample-${index}`}
          cx={fmt(point.x)}
          cy={fmt(point.y)}
          r={index === 2 ? "5" : "3.2"}
          fill={index === 2 ? TOKEN.accent : TOKEN.surface}
          stroke={TOKEN.accent}
          strokeWidth="1.3"
        />
      ))}
    </g>
  );
}

function renderChronograph(seed: number) {
  const rng = createRng(seed);
  const cx = 248;
  const cy = 200;
  const progress = 0.36 + rng() * 0.36;
  const ringRadius = 108;
  const circumference = 2 * Math.PI * ringRadius;
  const handAngle = progress * Math.PI * 2 - Math.PI / 2;
  const ticks = Array.from({ length: 60 }, (_, index) => {
    const angle = (index / 60) * Math.PI * 2 - Math.PI / 2;
    const major = index % 5 === 0;
    const inner = major ? 118 : 124;
    return {
      x1: cx + Math.cos(angle) * inner,
      y1: cy + Math.sin(angle) * inner,
      x2: cx + Math.cos(angle) * 132,
      y2: cy + Math.sin(angle) * 132,
      major,
    };
  });
  const taskRows = Array.from({ length: 4 }, (_, index) => ({
    y: 128 + index * 42,
    width: 62 + rng() * 66,
    complete: index < Math.ceil(progress * 4),
  }));

  return (
    <g>
      <circle cx={cx} cy={cy} r="134" fill="none" stroke={TOKEN.borderStrong} strokeWidth="1" opacity="0.4" />
      {ticks.map((tick, index) => (
        <line
          key={`tick-${index}`}
          x1={fmt(tick.x1)}
          y1={fmt(tick.y1)}
          x2={fmt(tick.x2)}
          y2={fmt(tick.y2)}
          stroke={tick.major ? TOKEN.inkSecondary : TOKEN.borderStrong}
          strokeWidth={tick.major ? "1.8" : "1"}
          opacity={tick.major ? "0.72" : "0.42"}
        />
      ))}
      <circle cx={cx} cy={cy} r={ringRadius} fill="none" stroke={TOKEN.surfaceMuted} strokeWidth="7" />
      <circle
        cx={cx}
        cy={cy}
        r={ringRadius}
        fill="none"
        stroke={TOKEN.accent}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${fmt(circumference * progress)} ${fmt(circumference)}`}
        transform={`rotate(-90 ${cx} ${cy})`}
      />
      <circle cx={cx} cy={cy} r="82" fill={TOKEN.surface} stroke={TOKEN.borderStrong} strokeWidth="1" opacity="0.92" />
      <line
        x1={cx}
        y1={cy}
        x2={fmt(cx + Math.cos(handAngle) * 58)}
        y2={fmt(cy + Math.sin(handAngle) * 58)}
        stroke={TOKEN.accent}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx={cx} cy={cy} r="10" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="2" />
      <circle cx={cx} cy={cy} r="3.5" fill={TOKEN.accent} />
      {taskRows.map((row, index) => (
        <g key={`task-${index}`}>
          <circle
            cx="438"
            cy={row.y}
            r="7"
            fill={row.complete ? TOKEN.accent : "none"}
            stroke={row.complete ? TOKEN.accent : TOKEN.inkMuted}
            strokeWidth="1.4"
            opacity={row.complete ? "0.9" : "0.55"}
          />
          <rect
            x="456"
            y={row.y - 4}
            width={fmt(row.width)}
            height="8"
            rx="4"
            fill={row.complete ? TOKEN.inkSecondary : TOKEN.borderStrong}
            opacity={row.complete ? "0.75" : "0.45"}
          />
        </g>
      ))}
    </g>
  );
}

function renderSpectrum(seed: number) {
  const rng = createRng(seed);
  const fills = [
    TOKEN.bg,
    TOKEN.surface,
    TOKEN.surfaceMuted,
    TOKEN.inkMuted,
    TOKEN.inkSecondary,
    TOKEN.accent,
    TOKEN.accentHover,
  ];
  const highlight = seed % fills.length;
  const swatches = fills.map((fill, index) => {
    const jitter = (rng() - 0.5) * 10;
    const height = 82 + index * 18 + jitter;
    return {
      x: 62 + index * 68,
      y: 318 - height,
      width: 50,
      height,
      fill,
      highlight: index === highlight,
    };
  });
  const circleShift = (rng() - 0.5) * 8;
  const gridCells = Array.from({ length: 6 }, (_, index) => ({
    x: 382 + (index % 3) * 64,
    y: 64 + Math.floor(index / 3) * 38,
    fill: index % 3 === 0 ? TOKEN.surfaceMuted : index % 3 === 1 ? TOKEN.inkMuted : TOKEN.accent,
  }));

  return (
    <g>
      <circle cx={fmt(132 + circleShift)} cy="92" r="38" fill={TOKEN.surfaceMuted} fillOpacity="0.7" stroke={TOKEN.inkSecondary} strokeWidth="1.2" />
      <circle cx={fmt(174 - circleShift)} cy="92" r="38" fill={TOKEN.accent} fillOpacity="0.18" stroke={TOKEN.accent} strokeWidth="1.4" />
      {gridCells.map((cell, index) => (
        <rect
          key={`cell-${index}`}
          x={cell.x}
          y={cell.y}
          width="54"
          height="30"
          rx="4"
          fill={cell.fill}
          opacity={index % 3 === 2 ? "0.32" : "0.55"}
          stroke={TOKEN.borderStrong}
          strokeWidth="1"
        />
      ))}
      <line x1="62" y1="318" x2="534" y2="318" stroke={TOKEN.borderStrong} strokeWidth="1" opacity="0.55" />
      {swatches.map((swatch, index) => (
        <g key={`swatch-${index}`}>
          <rect
            x={swatch.x}
            y={fmt(swatch.y)}
            width={swatch.width}
            height={fmt(swatch.height)}
            rx="8"
            fill={swatch.fill}
            stroke={swatch.highlight ? TOKEN.accent : TOKEN.borderStrong}
            strokeWidth={swatch.highlight ? "2.2" : "1"}
            strokeOpacity={swatch.highlight ? "0.95" : "0.35"}
          />
          <line
            x1={swatch.x + 10}
            y1={fmt(swatch.y + 14)}
            x2={swatch.x + swatch.width - 10}
            y2={fmt(swatch.y + 14)}
            stroke={TOKEN.surface}
            strokeWidth="2"
            opacity="0.28"
          />
        </g>
      ))}
      <circle cx={fmt(174 - circleShift)} cy="92" r="7" fill={TOKEN.surface} stroke={TOKEN.accent} strokeWidth="1.4" />
    </g>
  );
}

function renderAlgorithm(seed: number) {
  const rng = createRng(seed);
  const values = Array.from({ length: 14 }, () => 44 + Math.floor(rng() * 194));
  const firstIndex = (seed >>> 3) % values.length;
  let secondIndex = (firstIndex + 3 + ((seed >>> 9) % (values.length - 2))) % values.length;
  if (secondIndex === firstIndex) {
    secondIndex = (firstIndex + 1) % values.length;
  }
  const barWidth = 22;
  const gap = 14;
  const startX = 68;
  const baseline = 330;
  const firstX = startX + firstIndex * (barWidth + gap) + barWidth / 2;
  const secondX = startX + secondIndex * (barWidth + gap) + barWidth / 2;
  const firstTop = baseline - values[firstIndex];
  const secondTop = baseline - values[secondIndex];
  const arcTop = Math.min(firstTop, secondTop) - 34;
  const midX = (firstX + secondX) / 2;

  return (
    <g>
      {[80, 160, 240].map((offset) => (
        <line
          key={`h-${offset}`}
          x1="54"
          y1={baseline - offset}
          x2="586"
          y2={baseline - offset}
          stroke={TOKEN.borderStrong}
          strokeWidth="1"
          opacity="0.22"
        />
      ))}
      <line x1="54" y1={baseline} x2="586" y2={baseline} stroke={TOKEN.inkMuted} strokeWidth="1.4" opacity="0.55" />
      {values.map((value, index) => {
        const highlighted = index === firstIndex || index === secondIndex;
        const x = startX + index * (barWidth + gap);
        return (
          <rect
            key={`bar-${index}`}
            x={x}
            y={baseline - value}
            width={barWidth}
            height={value}
            rx="5"
            fill={highlighted ? TOKEN.accent : index % 2 === 0 ? TOKEN.inkSecondary : TOKEN.inkMuted}
            opacity={highlighted ? "0.94" : "0.34"}
          />
        );
      })}
      <path
        d={`M ${fmt(firstX)} ${fmt(firstTop - 8)} Q ${fmt(midX)} ${fmt(arcTop)} ${fmt(secondX)} ${fmt(secondTop - 8)}`}
        fill="none"
        stroke={TOKEN.accent}
        strokeWidth="1.5"
        strokeDasharray="5 6"
        strokeLinecap="round"
        opacity="0.8"
      />
      <circle cx={fmt(firstX)} cy={fmt(firstTop - 8)} r="3.5" fill={TOKEN.accent} />
      <circle cx={fmt(secondX)} cy={fmt(secondTop - 8)} r="3.5" fill={TOKEN.accent} />
    </g>
  );
}

function renderBlueprint(seed: number, gradientId: string) {
  const rng = createRng(seed);
  const offsetX = 18 + rng() * 28;
  const offsetY = 12 + rng() * 20;
  const hatchStep = 14 + rng() * 4;
  const hatchLines = Array.from({ length: 18 }, (_, index) => {
    const start = 344 + index * hatchStep;
    return { x1: start, y1: 344, x2: start + 216, y2: 128 };
  });
  const corners = [
    { x: 54, y: 54 },
    { x: 586, y: 54 },
    { x: 54, y: 346 },
    { x: 586, y: 346 },
  ];

  return (
    <g>
      <defs>
        <clipPath id={`${gradientId}-hatch`}>
          <rect x="352" y="110" width="128" height="180" />
        </clipPath>
      </defs>
      <line x1="320" y1="42" x2="320" y2="358" stroke={TOKEN.borderStrong} strokeWidth="1" strokeDasharray="3 8" opacity="0.4" />
      <line x1="42" y1="200" x2="598" y2="200" stroke={TOKEN.borderStrong} strokeWidth="1" strokeDasharray="3 8" opacity="0.4" />
      <rect x="112" y="78" width="360" height="244" fill={TOKEN.surface} stroke={TOKEN.borderStrong} strokeWidth="1.2" opacity="0.9" />
      <rect
        x={fmt(112 + offsetX)}
        y={fmt(78 + offsetY)}
        width="360"
        height="244"
        fill="none"
        stroke={TOKEN.accent}
        strokeWidth="1.4"
        strokeDasharray="7 5"
      />
      <g clipPath={`url(#${gradientId}-hatch)`}>
        {hatchLines.map((line, index) => (
          <line
            key={`hatch-${index}`}
            x1={fmt(line.x1)}
            y1={line.y1}
            x2={fmt(line.x2)}
            y2={line.y2}
            stroke={TOKEN.inkSecondary}
            strokeWidth="1"
            opacity="0.32"
          />
        ))}
        <rect x="352" y="110" width="128" height="180" fill="none" stroke={TOKEN.accent} strokeWidth="1" opacity="0.4" />
      </g>
      <line x1="112" y1="78" x2="356" y2="322" stroke={TOKEN.inkMuted} strokeWidth="1" strokeDasharray="2 10" opacity="0.45" />
      {corners.map((corner, index) => (
        <g key={`corner-${index}`} opacity="0.72">
          <line x1={corner.x - 12} y1={corner.y} x2={corner.x + 12} y2={corner.y} stroke={TOKEN.inkMuted} strokeWidth="1.4" />
          <line x1={corner.x} y1={corner.y - 12} x2={corner.x} y2={corner.y + 12} stroke={TOKEN.inkMuted} strokeWidth="1.4" />
          <circle cx={corner.x} cy={corner.y} r="6" fill="none" stroke={TOKEN.inkMuted} strokeWidth="1" />
        </g>
      ))}
      <rect
        x={fmt(112 + offsetX + 22)}
        y={fmt(78 + offsetY + 22)}
        width="44"
        height="44"
        fill={TOKEN.accent}
        opacity="0.2"
      />
      <rect
        x={fmt(112 + offsetX + 22)}
        y={fmt(78 + offsetY + 22)}
        width="44"
        height="44"
        fill="none"
        stroke={TOKEN.accent}
        strokeWidth="1.2"
      />
    </g>
  );
}

export function WorkCraftArtwork({
  work,
  variant = "card",
  className,
}: WorkCraftArtworkProps) {
  const seed = computeWorkSeed(work);
  const archetype = resolveWorkCraftArchetype(work);
  const safeVariant = String(variant || "card").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "card";
  const gradientId = `vb-craft-${archetype}-${seed.toString(36)}-${safeVariant}`;

  let scene: React.ReactNode;
  switch (archetype) {
    case "orbital":
      scene = renderOrbital(seed, gradientId);
      break;
    case "telemetry":
      scene = renderTelemetry(seed, gradientId);
      break;
    case "bezier":
      scene = renderBezier(seed);
      break;
    case "chronograph":
      scene = renderChronograph(seed);
      break;
    case "spectrum":
      scene = renderSpectrum(seed);
      break;
    case "algorithm":
      scene = renderAlgorithm(seed);
      break;
    default:
      scene = renderBlueprint(seed, gradientId);
      break;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 640 400"
      preserveAspectRatio="xMidYMid slice"
      className={className ? `${styles.craftArtwork} ${className}` : styles.craftArtwork}
      data-work-craft={archetype}
      data-work-craft-seed={seed}
      data-work-craft-variant={safeVariant}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${gradientId}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={TOKEN.surfaceMuted} />
          <stop offset="100%" stopColor={TOKEN.bg} />
        </linearGradient>
        {archetype === "orbital" ? (
          <radialGradient id={`${gradientId}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={TOKEN.accent} stopOpacity="0.42" />
            <stop offset="55%" stopColor={TOKEN.accent} stopOpacity="0.12" />
            <stop offset="100%" stopColor={TOKEN.accent} stopOpacity="0" />
          </radialGradient>
        ) : null}
        {archetype === "telemetry" ? (
          <linearGradient id={`${gradientId}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={TOKEN.accent} stopOpacity="0.28" />
            <stop offset="100%" stopColor={TOKEN.accent} stopOpacity="0" />
          </linearGradient>
        ) : null}
      </defs>
      <rect x="0" y="0" width="640" height="400" fill={`url(#${gradientId}-bg)`} />
      {scene}
    </svg>
  );
}

export default WorkCraftArtwork;
