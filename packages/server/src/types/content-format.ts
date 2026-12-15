import { BadRequestException } from '@nestjs/common';

export const CONTENT_FORMATS = ['markdown', 'html'] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export const HTML_ARTICLE_PREVIEW_TEXT = '';

export function normalizeContentFormat(value: unknown): ContentFormat {
  return value === 'html' ? 'html' : 'markdown';
}

export function assertValidContentFormat(value: unknown): ContentFormat | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === 'markdown' || value === 'html') {
    return value;
  }
  throw new BadRequestException('contentFormat must be "markdown" or "html"');
}
