import MindElixir, { DARK_THEME, SIDE, THEME } from 'mind-elixir';
import type { MindElixirData, NodeObj, SummarySvg, Theme } from 'mind-elixir';

type MindMapArrow = NonNullable<MindElixirData['arrows']>[number];
type MindMapSummary = NonNullable<MindElixirData['summaries']>[number];

export const DEFAULT_ROOT_TOPIC = '中心主题';

export type MindMapDirection = 0 | 1 | 2 | 3;

export interface ParsedMindMapContent {
  data: MindElixirData;
  wasReset: boolean;
}

const VALID_DIRECTIONS = new Set<MindMapDirection>([0, 1, 2, 3]);
const VALID_IMAGE_FITS = new Set<'fill' | 'contain' | 'cover'>(['fill', 'contain', 'cover']);
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;
const SAFE_HYPERLINK_SCHEME = /^(https?:|mailto:|#|\/)/i;
const EXPLICIT_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isStringRecord = (value: unknown): value is Record<string, string> => {
  if (!isPlainObject(value)) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === 'string');
};

const copyStringRecord = (value: Record<string, string>): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    result[key] = entry;
  }
  return result;
};

const isStyleValueRecord = (value: unknown): value is Record<string, string | number> => {
  if (!isPlainObject(value)) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === 'string' || isFiniteNumber(entry));
};

const copyStyleValueRecord = (
  value: Record<string, string | number>,
): Record<string, string | number> => {
  const result: Record<string, string | number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    result[key] = entry;
  }
  return result;
};

const sanitizeHyperLink = (raw: string): string | undefined => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (EXPLICIT_SCHEME.test(trimmed) && !SAFE_HYPERLINK_SCHEME.test(trimmed)) {
    return undefined;
  }
  return trimmed;
};

const normalizeRootTopic = (topic?: string): string => {
  const trimmed = typeof topic === 'string' ? topic.trim() : '';
  return trimmed || DEFAULT_ROOT_TOPIC;
};

const sanitizeAndValidateNode = (value: unknown, seen = new Set<unknown>()): NodeObj | null => {
  if (!isPlainObject(value) || seen.has(value)) {
    return null;
  }

  if (typeof value.id !== 'string' || value.id.trim().length === 0) {
    return null;
  }
  if (typeof value.topic !== 'string') {
    return null;
  }

  let sanitizedStyle: Record<string, string> | undefined;
  if (value.style !== undefined) {
    if (!isStringRecord(value.style)) {
      return null;
    }
    sanitizedStyle = copyStringRecord(value.style);
  }

  let sanitizedHyperLink: string | undefined;
  if (value.hyperLink !== undefined) {
    if (typeof value.hyperLink !== 'string') {
      return null;
    }
    sanitizedHyperLink = sanitizeHyperLink(value.hyperLink);
  }

  let sanitizedExpanded: boolean | undefined;
  if (value.expanded !== undefined) {
    if (typeof value.expanded !== 'boolean') {
      return null;
    }
    sanitizedExpanded = value.expanded;
  }

  let sanitizedDirection: 0 | 1 | undefined;
  if (value.direction !== undefined) {
    if (value.direction !== 0 && value.direction !== 1) {
      return null;
    }
    sanitizedDirection = value.direction;
  }

  let sanitizedBranchColor: string | undefined;
  if (value.branchColor !== undefined) {
    if (typeof value.branchColor !== 'string') {
      return null;
    }
    sanitizedBranchColor = value.branchColor;
  }

  let sanitizedNote: string | undefined;
  if (value.note !== undefined) {
    if (typeof value.note !== 'string') {
      return null;
    }
    sanitizedNote = value.note;
  }

  let sanitizedIcons: string[] | undefined;
  if (value.icons !== undefined) {
    if (!Array.isArray(value.icons) || !value.icons.every((item) => typeof item === 'string')) {
      return null;
    }
    sanitizedIcons = value.icons.slice();
  }

  let sanitizedTags: NodeObj['tags'];
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags)) {
      return null;
    }
    const nextTags: NonNullable<NodeObj['tags']> = [];
    for (const entry of value.tags) {
      if (typeof entry === 'string') {
        nextTags.push(entry);
        continue;
      }
      if (!isPlainObject(entry) || typeof entry.text !== 'string') {
        return null;
      }
      let nextTagClassName: string | undefined;
      if (entry.className !== undefined) {
        if (typeof entry.className !== 'string') {
          return null;
        }
        nextTagClassName = entry.className;
      }
      let nextTagStyle: Record<string, string> | undefined;
      if (entry.style !== undefined) {
        if (!isStringRecord(entry.style)) {
          return null;
        }
        nextTagStyle = copyStringRecord(entry.style);
      }
      nextTags.push({
        text: entry.text,
        ...(nextTagClassName !== undefined ? { className: nextTagClassName } : {}),
        ...(nextTagStyle !== undefined ? { style: nextTagStyle } : {}),
      });
    }
    sanitizedTags = nextTags;
  }

  let sanitizedImage: NodeObj['image'];
  if (value.image !== undefined) {
    if (!isPlainObject(value.image)) {
      return null;
    }
    const { url, width, height, fit } = value.image;
    if (
      typeof url !== 'string' ||
      !isFiniteNumber(width) ||
      width < 0 ||
      !isFiniteNumber(height) ||
      height < 0
    ) {
      return null;
    }
    if (
      fit !== undefined &&
      (typeof fit !== 'string' ||
        !VALID_IMAGE_FITS.has(fit as 'fill' | 'contain' | 'cover'))
    ) {
      return null;
    }
    sanitizedImage = {
      url,
      width,
      height,
      ...(fit !== undefined ? { fit: fit as 'fill' | 'contain' | 'cover' } : {}),
    };
  }

  let sanitizedChildren: NodeObj[] | undefined;
  if (value.children !== undefined) {
    if (!Array.isArray(value.children)) {
      return null;
    }
    seen.add(value);
    const nextChildren: NodeObj[] = [];
    for (const child of value.children) {
      const sanitizedChild = sanitizeAndValidateNode(child, seen);
      if (!sanitizedChild) {
        seen.delete(value);
        return null;
      }
      nextChildren.push(sanitizedChild);
    }
    seen.delete(value);
    sanitizedChildren = nextChildren;
  }

  // Explicitly copy safe fields so dangerouslySetInnerHTML and runtime parent pointers are stripped.
  const sanitized: NodeObj = {
    id: value.id,
    topic: value.topic,
  };

  if (sanitizedStyle !== undefined) {
    sanitized.style = sanitizedStyle as NodeObj['style'];
  }
  if (sanitizedChildren !== undefined) {
    sanitized.children = sanitizedChildren;
  }
  if (sanitizedTags !== undefined) {
    sanitized.tags = sanitizedTags;
  }
  if (sanitizedIcons !== undefined) {
    sanitized.icons = sanitizedIcons;
  }
  if (sanitizedHyperLink !== undefined) {
    sanitized.hyperLink = sanitizedHyperLink;
  }
  if (sanitizedExpanded !== undefined) {
    sanitized.expanded = sanitizedExpanded;
  }
  if (sanitizedDirection !== undefined) {
    sanitized.direction = sanitizedDirection;
  }
  if (sanitizedImage !== undefined) {
    sanitized.image = sanitizedImage;
  }
  if (sanitizedBranchColor !== undefined) {
    sanitized.branchColor = sanitizedBranchColor;
  }
  if (sanitizedNote !== undefined) {
    sanitized.note = sanitizedNote;
  }
  if (value.metadata !== undefined) {
    sanitized.metadata = value.metadata;
  }

  return sanitized;
};

const isValidDelta = (value: unknown): value is { x: number; y: number } =>
  isPlainObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);

const sanitizeAndValidateArrow = (value: unknown): MindMapArrow | null => {
  if (!isPlainObject(value)) {
    return null;
  }
  if (
    typeof value.id !== 'string' ||
    value.id.trim().length === 0 ||
    typeof value.from !== 'string' ||
    value.from.trim().length === 0 ||
    typeof value.to !== 'string' ||
    value.to.trim().length === 0 ||
    typeof value.label !== 'string'
  ) {
    return null;
  }
  let safeDelta1: { x: number; y: number } | undefined;
  if (value.delta1 !== undefined) {
    if (!isValidDelta(value.delta1)) {
      return null;
    }
    safeDelta1 = { x: value.delta1.x, y: value.delta1.y };
  }
  let safeDelta2: { x: number; y: number } | undefined;
  if (value.delta2 !== undefined) {
    if (!isValidDelta(value.delta2)) {
      return null;
    }
    safeDelta2 = { x: value.delta2.x, y: value.delta2.y };
  }
  let safeBidirectional: boolean | undefined;
  if (value.bidirectional !== undefined) {
    if (typeof value.bidirectional !== 'boolean') {
      return null;
    }
    safeBidirectional = value.bidirectional;
  }
  let safeStyle: Record<string, string | number> | undefined;
  if (value.style !== undefined) {
    if (!isStyleValueRecord(value.style)) {
      return null;
    }
    safeStyle = copyStyleValueRecord(value.style);
  }

  return {
    id: value.id,
    from: value.from,
    to: value.to,
    label: value.label,
    ...(safeDelta1 !== undefined ? { delta1: safeDelta1 } : {}),
    ...(safeDelta2 !== undefined ? { delta2: safeDelta2 } : {}),
    ...(safeBidirectional !== undefined ? { bidirectional: safeBidirectional } : {}),
    ...(safeStyle !== undefined ? { style: safeStyle as MindMapArrow['style'] } : {}),
  } as MindMapArrow;
};

const sanitizeAndValidateSummary = (value: unknown): MindMapSummary | null => {
  if (!isPlainObject(value)) {
    return null;
  }
  if (
    typeof value.id !== 'string' ||
    value.id.trim().length === 0 ||
    typeof value.parent !== 'string' ||
    value.parent.trim().length === 0 ||
    typeof value.label !== 'string' ||
    typeof value.start !== 'number' ||
    !Number.isInteger(value.start) ||
    value.start < 0 ||
    typeof value.end !== 'number' ||
    !Number.isInteger(value.end) ||
    value.end < value.start
  ) {
    return null;
  }
  let safeStyle: Record<string, string | number> | undefined;
  if (value.style !== undefined) {
    if (!isStyleValueRecord(value.style)) {
      return null;
    }
    safeStyle = copyStyleValueRecord(value.style);
  }

  return {
    id: value.id,
    parent: value.parent,
    label: value.label,
    start: value.start,
    end: value.end,
    ...(safeStyle !== undefined ? { style: safeStyle as MindMapSummary['style'] } : {}),
  };
};

export const isValidMindElixirNode = (value: unknown, seen = new Set<unknown>()): value is NodeObj =>
  sanitizeAndValidateNode(value, seen) !== null;

export const createDefaultMindElixirData = (rootTopic?: string): MindElixirData => {
  const data = MindElixir.new(normalizeRootTopic(rootTopic));
  return {
    ...data,
    direction: SIDE,
  };
};

export const sanitizeMindElixirData = (data: MindElixirData): MindElixirData => {
  const safeNodeData = sanitizeAndValidateNode(data.nodeData) || data.nodeData;

  // Strip persisted theme so active light or dark mode always drives canvas contrast.
  const sanitized: MindElixirData = {
    nodeData: safeNodeData,
    direction:
      data.direction !== undefined && VALID_DIRECTIONS.has(data.direction) ? data.direction : SIDE,
  };

  if (Array.isArray(data.arrows) && data.arrows.length > 0) {
    const safeArrows = data.arrows
      .map((entry) => sanitizeAndValidateArrow(entry))
      .filter((entry): entry is MindMapArrow => entry !== null);
    if (safeArrows.length > 0) {
      sanitized.arrows = safeArrows;
    }
  }
  if (Array.isArray(data.summaries) && data.summaries.length > 0) {
    const safeSummaries = data.summaries
      .map((entry) => sanitizeAndValidateSummary(entry))
      .filter((entry): entry is MindMapSummary => entry !== null);
    if (safeSummaries.length > 0) {
      sanitized.summaries = safeSummaries;
    }
  }
  if (typeof data.compact === 'boolean') {
    sanitized.compact = data.compact;
  }
  if (isPlainObject(data.meta)) {
    sanitized.meta = data.meta;
  }

  return sanitized;
};

export const parseMindMapContent = (raw: unknown, fallbackTitle?: string): ParsedMindMapContent => {
  if (raw === null || raw === undefined) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: false,
    };
  }

  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {
        data: createDefaultMindElixirData(fallbackTitle),
        wasReset: false,
      };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        data: createDefaultMindElixirData(fallbackTitle),
        wasReset: true,
      };
    }
  }

  if (!isPlainObject(parsed)) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  const sanitizedRoot = sanitizeAndValidateNode(parsed.nodeData);
  if (!sanitizedRoot) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  if (
    parsed.direction !== undefined &&
    (typeof parsed.direction !== 'number' ||
      !VALID_DIRECTIONS.has(parsed.direction as MindMapDirection))
  ) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  if (parsed.compact !== undefined && typeof parsed.compact !== 'boolean') {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  if (parsed.meta !== undefined && !isPlainObject(parsed.meta)) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  let sanitizedArrows: MindMapArrow[] | undefined;
  if (parsed.arrows !== undefined) {
    if (!Array.isArray(parsed.arrows)) {
      return {
        data: createDefaultMindElixirData(fallbackTitle),
        wasReset: true,
      };
    }
    sanitizedArrows = [];
    for (const arrow of parsed.arrows) {
      const safeArrow = sanitizeAndValidateArrow(arrow);
      if (!safeArrow) {
        return {
          data: createDefaultMindElixirData(fallbackTitle),
          wasReset: true,
        };
      }
      sanitizedArrows.push(safeArrow);
    }
  }

  let sanitizedSummaries: MindMapSummary[] | undefined;
  if (parsed.summaries !== undefined) {
    if (!Array.isArray(parsed.summaries)) {
      return {
        data: createDefaultMindElixirData(fallbackTitle),
        wasReset: true,
      };
    }
    sanitizedSummaries = [];
    for (const summary of parsed.summaries) {
      const safeSummary = sanitizeAndValidateSummary(summary);
      if (!safeSummary) {
        return {
          data: createDefaultMindElixirData(fallbackTitle),
          wasReset: true,
        };
      }
      sanitizedSummaries.push(safeSummary);
    }
  }

  const normalized: MindElixirData = {
    nodeData: sanitizedRoot,
    direction:
      parsed.direction !== undefined ? (parsed.direction as MindMapDirection) : SIDE,
    ...(sanitizedArrows && sanitizedArrows.length > 0 ? { arrows: sanitizedArrows } : {}),
    ...(sanitizedSummaries && sanitizedSummaries.length > 0
      ? { summaries: sanitizedSummaries }
      : {}),
    ...(typeof parsed.compact === 'boolean' ? { compact: parsed.compact } : {}),
    ...(isPlainObject(parsed.meta) ? { meta: parsed.meta } : {}),
  };

  return {
    data: sanitizeMindElixirData(normalized),
    wasReset: false,
  };
};

export const serializeMindMapContent = (data: MindElixirData): string => {
  const sanitized = sanitizeMindElixirData(data);
  // Drop runtime parent references and disallowed HTML injection fields during JSON encoding.
  return JSON.stringify(sanitized, (key, value) => {
    if (key === 'dangerouslySetInnerHTML') {
      return undefined;
    }
    if (key === 'parent' && typeof value !== 'string') {
      return undefined;
    }
    return value;
  });
};

export const buildAdminMindElixirTheme = (isDark: boolean): Theme => {
  if (isDark) {
    return {
      ...DARK_THEME,
      name: 'VanBlogDark',
      type: 'dark',
      cssVar: {
        ...DARK_THEME.cssVar,
        '--bgcolor': '#14171f',
        '--root-bgcolor': '#2563eb',
        '--root-color': '#ffffff',
        '--root-border-color': 'rgba(147, 197, 253, 0.35)',
        '--main-bgcolor': '#1e2430',
        '--main-color': '#f1f5f9',
        '--main-border': '1.5px solid #334155',
        '--main-bgcolor-transparent': 'rgba(30, 36, 48, 0.85)',
        '--color': '#cbd5e1',
        '--selected': '#60a5fa',
        '--accent-color': '#60a5fa',
        '--panel-bgcolor': '#1e2430',
        '--panel-color': '#f1f5f9',
        '--panel-border-color': '#334155',
      },
    };
  }

  return {
    ...THEME,
    name: 'VanBlogLight',
    type: 'light',
    cssVar: {
      ...THEME.cssVar,
      '--bgcolor': '#f8fafc',
      '--root-bgcolor': '#1e293b',
      '--root-color': '#ffffff',
      '--root-border-color': 'rgba(15, 23, 42, 0.16)',
      '--main-bgcolor': '#ffffff',
      '--main-color': '#1e293b',
      '--main-border': '1.5px solid #cbd5e1',
      '--main-bgcolor-transparent': 'rgba(255, 255, 255, 0.9)',
      '--color': '#334155',
      '--selected': '#2563eb',
      '--accent-color': '#2563eb',
      '--panel-bgcolor': '#ffffff',
      '--panel-color': '#1e293b',
      '--panel-border-color': '#e2e8f0',
    },
  };
};

export const applyImportedMindMapToInstance = (
  mind: MindElixir,
  importedData: MindElixirData,
  theme: Theme,
): MindMapDirection => {
  const nextDirection: MindMapDirection =
    importedData.direction !== undefined && VALID_DIRECTIONS.has(importedData.direction)
      ? (importedData.direction as MindMapDirection)
      : SIDE;
  const nextCompact = Boolean(importedData.compact);

  // MindElixir.refresh ignores top-level direction, compact, and clearing old meta when omitted.
  mind.direction = nextDirection;
  mind.compact = nextCompact;
  mind.meta = importedData.meta;
  mind.changeTheme(theme, false);
  mind.refresh({
    ...importedData,
    direction: nextDirection,
    compact: nextCompact,
  });
  mind.clearHistory?.();
  mind.toCenter();

  return nextDirection;
};

export const applyThemeToMindElixirInstance = (mind: MindElixir, theme: Theme): void => {
  const selectedSummaryId = mind.currentSummary?.summaryObj?.id;
  mind.changeTheme(theme, false);

  // Summaries bake theme --color into SVG stroke and label inline styles, so re-render them on theme switch.
  if (Array.isArray(mind.summaries) && mind.summaries.length > 0) {
    mind.renderSummary();
    if (selectedSummaryId && mind.nodes) {
      const targetId = `s-${selectedSummaryId}`;
      const matched = Array.from(mind.nodes.querySelectorAll('g')).find(
        (node) => node.id === targetId,
      );
      if (matched) {
        mind.selectSummary(matched as unknown as SummarySvg);
      }
    }
  }
};

const normalizeMarkdownLine = (topic: string): string =>
  topic.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

export const exportMindMapToMarkdown = (data: MindElixirData): string => {
  const lines: string[] = [];

  const visit = (node: NodeObj, depth: number) => {
    const label = normalizeMarkdownLine(node.topic || '') || DEFAULT_ROOT_TOPIC;
    if (depth === 0) {
      lines.push(`# ${label}`);
    } else if (depth === 1) {
      lines.push('', `## ${label}`);
    } else {
      const indent = '  '.repeat(depth - 2);
      lines.push(`${indent}- ${label}`);
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child, depth + 1);
      }
    }
  };

  visit(data.nodeData, 0);
  return `${lines.join('\n')}\n`;
};

export const sanitizeExportFilename = (title: string, extension: string): string => {
  const cleanedTitle = String(title || '')
    .replace(INVALID_FILENAME_CHARS, '-')
    .trim();
  const baseName = cleanedTitle || 'mindmap';
  const cleanedExtension = String(extension || '')
    .replace(/^\.+/, '')
    .trim();
  return cleanedExtension ? `${baseName}.${cleanedExtension}` : baseName;
};
