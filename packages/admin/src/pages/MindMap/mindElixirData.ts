import MindElixir, { DARK_THEME, SIDE, THEME } from 'mind-elixir';
import type { MindElixirData, NodeObj, Theme } from 'mind-elixir';

export const DEFAULT_ROOT_TOPIC = '中心主题';

export type MindMapDirection = 0 | 1 | 2 | 3;

export interface ParsedMindMapContent {
  data: MindElixirData;
  wasReset: boolean;
}

const VALID_DIRECTIONS = new Set<MindMapDirection>([0, 1, 2, 3]);
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;

const normalizeRootTopic = (topic?: string): string => {
  const trimmed = typeof topic === 'string' ? topic.trim() : '';
  return trimmed || DEFAULT_ROOT_TOPIC;
};

export const isValidMindElixirNode = (value: unknown, seen = new Set<unknown>()): value is NodeObj => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) {
    return false;
  }
  if (typeof candidate.topic !== 'string') {
    return false;
  }

  if (candidate.children !== undefined) {
    if (!Array.isArray(candidate.children)) {
      return false;
    }
    seen.add(value);
    for (const child of candidate.children) {
      if (!isValidMindElixirNode(child, seen)) {
        return false;
      }
    }
    seen.delete(value);
  }

  return true;
};

export const createDefaultMindElixirData = (rootTopic?: string): MindElixirData => {
  const data = MindElixir.new(normalizeRootTopic(rootTopic));
  return {
    ...data,
    direction: SIDE,
  };
};

export const sanitizeMindElixirData = (data: MindElixirData): MindElixirData => {
  // Strip persisted theme so active light or dark mode always drives canvas contrast.
  const sanitized: MindElixirData = {
    nodeData: data.nodeData,
    direction:
      data.direction !== undefined && VALID_DIRECTIONS.has(data.direction) ? data.direction : SIDE,
  };

  if (Array.isArray(data.arrows) && data.arrows.length > 0) {
    sanitized.arrows = data.arrows;
  }
  if (Array.isArray(data.summaries) && data.summaries.length > 0) {
    sanitized.summaries = data.summaries;
  }
  if (typeof data.compact === 'boolean') {
    sanitized.compact = data.compact;
  }
  if (data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta)) {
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

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  const candidate = parsed as Record<string, unknown>;
  if (!isValidMindElixirNode(candidate.nodeData)) {
    return {
      data: createDefaultMindElixirData(fallbackTitle),
      wasReset: true,
    };
  }

  const direction =
    typeof candidate.direction === 'number' &&
    VALID_DIRECTIONS.has(candidate.direction as MindMapDirection)
      ? (candidate.direction as MindMapDirection)
      : SIDE;

  const normalized: MindElixirData = {
    nodeData: candidate.nodeData,
    direction,
    arrows: Array.isArray(candidate.arrows) ? (candidate.arrows as MindElixirData['arrows']) : undefined,
    summaries: Array.isArray(candidate.summaries)
      ? (candidate.summaries as MindElixirData['summaries'])
      : undefined,
    compact: typeof candidate.compact === 'boolean' ? candidate.compact : undefined,
    meta:
      candidate.meta && typeof candidate.meta === 'object' && !Array.isArray(candidate.meta)
        ? (candidate.meta as Record<string, unknown>)
        : undefined,
  };

  return {
    data: sanitizeMindElixirData(normalized),
    wasReset: false,
  };
};

export const serializeMindMapContent = (data: MindElixirData): string => {
  const sanitized = sanitizeMindElixirData(data);
  // Drop runtime parent references that create circular structures in raw node trees.
  return JSON.stringify(sanitized, (key, value) => {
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
