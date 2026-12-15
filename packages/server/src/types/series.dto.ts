import type { ContentFormat } from './content-format';

export const SERIES_STATUSES = ['draft', 'published', 'archived'] as const;
export type SeriesStatus = (typeof SERIES_STATUSES)[number];

export const SERIES_SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_SERIES_SLUG_LENGTH = 80;
export const MAX_SERIES_TITLE_LENGTH = 160;
export const MAX_SERIES_DESCRIPTION_LENGTH = 2000;

export interface SeriesRecord {
  id: number;
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  status: SeriesStatus;
  sortOrder: number;
  version: number;
  itemCount?: number;
  publishedCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesItemAdmin {
  seriesId: number;
  articleId: number;
  position: number;
  title: string;
  pathname: string;
  contentFormat: ContentFormat;
  hidden: boolean;
  private: boolean;
  hasPassword: boolean;
  deleted: boolean;
  privateCategory: boolean;
  publicDiscoverable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesPublicSummary {
  id: number;
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  sortOrder: number;
  publishedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesPublicItem {
  id: number;
  title: string;
  pathname?: string;
  contentFormat: ContentFormat;
  tags?: string[];
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesNavChapterLink {
  id: number;
  title: string;
  pathname?: string;
}

export interface ArticleSeriesNavEntry {
  id: number;
  slug: string;
  title: string;
  chapter: number;
  total: number;
  previous: SeriesNavChapterLink | null;
  next: SeriesNavChapterLink | null;
}

export interface CreateSeriesDto {
  slug: string;
  title: string;
  description?: string;
  coverImage?: string | null;
  status?: SeriesStatus;
  sortOrder?: number;
}

export interface UpdateSeriesDto {
  slug?: string;
  title?: string;
  description?: string;
  coverImage?: string | null;
  status?: SeriesStatus;
  sortOrder?: number;
}

export interface SetSeriesItemsDto {
  expectedVersion?: number;
  articleIds: number[];
}

export interface BackupSeriesItemRow {
  seriesId: number;
  articleId: number;
  position: number;
  createdAt?: Date | string;
}

export function normalizeSeriesStatus(rawStatus: unknown, fallback: SeriesStatus = 'draft'): SeriesStatus {
  if (rawStatus === undefined || rawStatus === null || rawStatus === '') {
    return fallback;
  }
  if (rawStatus === 'draft' || rawStatus === 'published' || rawStatus === 'archived') {
    return rawStatus;
  }
  throw new Error('Series status must be one of: draft, published, archived');
}

export function normalizeSeriesSlug(rawSlug: unknown): string {
  const slug = String(rawSlug || '').trim();
  if (
    slug.length < 1 ||
    slug.length > MAX_SERIES_SLUG_LENGTH ||
    !SERIES_SLUG_REGEX.test(slug)
  ) {
    throw new Error(
      'Series slug must match ^[a-z0-9]+(-[a-z0-9]+)*$ and be 1 to 80 characters long',
    );
  }
  return slug;
}

export function normalizeSeriesTitle(rawTitle: unknown): string {
  const title = String(rawTitle || '').trim();
  if (title.length < 1 || title.length > MAX_SERIES_TITLE_LENGTH) {
    throw new Error('Series title must be between 1 and 160 characters long');
  }
  return title;
}

export function normalizeSeriesDescription(rawDescription: unknown): string {
  if (rawDescription === undefined || rawDescription === null) {
    return '';
  }
  const text = String(rawDescription);
  if (text.length > MAX_SERIES_DESCRIPTION_LENGTH) {
    throw new Error('Series description cannot exceed 2000 characters');
  }
  return text;
}
