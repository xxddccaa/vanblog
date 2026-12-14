import { BadRequestException } from '@nestjs/common';

export const CONTENT_FORMATS = ['markdown', 'html'] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export const HTML_ARTICLE_PREVIEW_TEXT = '单页交互 HTML 作品，点击查看体验';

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
