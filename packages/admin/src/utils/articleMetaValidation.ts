export const MAX_COVER_IMAGE_URL_LENGTH = 2048;
export const MAX_ARTICLE_SUMMARY_LENGTH = 500;

export function isValidCoverImageInput(raw: unknown): boolean {
  if (raw === undefined || raw === null) {
    return true;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return true;
  }
  if (trimmed.length > MAX_COVER_IMAGE_URL_LENGTH || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('/static/')) {
    return !trimmed.startsWith('//') && !trimmed.includes('\\');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function validateCoverImageField(_: unknown, value: unknown): Promise<void> {
  if (!isValidCoverImageInput(value)) {
    throw new Error('封面图仅支持 /static/... 站内路径或 http(s):// 链接（不超过 2048 字符）');
  }
}

export async function validateSummaryField(_: unknown, value: unknown): Promise<void> {
  if (value === undefined || value === null) {
    return;
  }
  const cleaned = String(value).replace(/\r\n/g, '\n').trim();
  if (cleaned.length > MAX_ARTICLE_SUMMARY_LENGTH) {
    throw new Error(`摘要不能超过 ${MAX_ARTICLE_SUMMARY_LENGTH} 个字符`);
  }
}

export function normalizeOptionalMetaFieldForCreate(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function normalizeOptionalMetaFieldForUpdate(value: unknown): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const trimmed = String(value).trim();
  return trimmed || null;
}
