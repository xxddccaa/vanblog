import { BadRequestException } from '@nestjs/common';
import {
  AdminSearchSetting,
  defaultSearchSetting,
  SEARCH_DEFAULT_DIMENSIONS,
  SEARCH_DEFAULT_MODEL,
  SEARCH_DIMENSION_MAX,
  SEARCH_DIMENSION_MIN,
  SearchSetting,
} from 'src/types/search.dto';
import { normalizeAiRequestBaseUrl } from './aiRequestUrl';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const MODEL_MAX_LENGTH = 200;
const API_KEY_MAX_LENGTH = 512;

const invalid = (field: string, message: string) =>
  new BadRequestException({
    statusCode: 400,
    message: `Invalid search setting "${field}": ${message}`,
    code: 'SEARCH_INVALID_INPUT',
    field,
  });

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function parseBoolean(value: unknown, field: string): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw invalid(field, 'expected a boolean');
}

function parseDimensions(value: unknown): number {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (
    typeof num !== 'number' ||
    !Number.isInteger(num) ||
    num < SEARCH_DIMENSION_MIN ||
    num > SEARCH_DIMENSION_MAX
  ) {
    throw invalid(
      'dimensions',
      `expected an integer between ${SEARCH_DIMENSION_MIN} and ${SEARCH_DIMENSION_MAX}`,
    );
  }
  return num;
}

function parseSingleLineString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw invalid(field, 'expected a string');
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw invalid(field, `longer than ${maxLength} characters`);
  }
  if (CONTROL_CHARACTERS.test(trimmed)) {
    throw invalid(field, 'contains control characters');
  }
  return trimmed;
}

/**
 * Applies a partial update on top of `current`.
 * `apiKey` semantics match SMTP pass: undefined or '' preserves stored secret; null clears it.
 */
export function applySearchSettingUpdate(current: SearchSetting, input: unknown): SearchSetting {
  if (!isRecord(input)) {
    throw invalid('body', 'expected an object');
  }

  const next: SearchSetting = {
    ...defaultSearchSetting,
    ...current,
  };

  if (input.semanticEnabled !== undefined) {
    next.semanticEnabled = parseBoolean(input.semanticEnabled, 'semanticEnabled');
  }

  if (input.baseUrl !== undefined) {
    const rawUrl = parseSingleLineString(input.baseUrl, 'baseUrl', 500);
    next.baseUrl = rawUrl ? normalizeAiRequestBaseUrl(rawUrl) : '';
  }

  if (input.apiKey === null) {
    next.apiKey = '';
  } else if (input.apiKey !== undefined && input.apiKey !== '') {
    next.apiKey = parseSingleLineString(input.apiKey, 'apiKey', API_KEY_MAX_LENGTH);
  }

  if (input.model !== undefined) {
    const model = parseSingleLineString(input.model, 'model', MODEL_MAX_LENGTH);
    next.model = model || SEARCH_DEFAULT_MODEL;
  }

  if (input.dimensions !== undefined) {
    next.dimensions = parseDimensions(input.dimensions);
  }

  if (next.semanticEnabled) {
    if (!next.baseUrl) {
      throw invalid('baseUrl', 'required when semantic search is enabled');
    }
    if (!next.apiKey) {
      throw invalid('apiKey', 'required when semantic search is enabled');
    }
    if (!next.model) {
      throw invalid('model', 'required when semantic search is enabled');
    }
  }

  return next;
}

/**
 * Lenient read path: tolerates legacy/partial records and falls back invalid fields to defaults.
 */
export function normalizeStoredSearchSetting(value: unknown): SearchSetting {
  const result: SearchSetting = { ...defaultSearchSetting };
  if (!isRecord(value)) {
    return result;
  }

  try {
    if (value.baseUrl !== undefined && value.baseUrl !== null) {
      const rawUrl = parseSingleLineString(value.baseUrl, 'baseUrl', 500);
      result.baseUrl = rawUrl ? normalizeAiRequestBaseUrl(rawUrl) : '';
    }
  } catch {
    result.baseUrl = '';
  }

  try {
    if (typeof value.apiKey === 'string') {
      result.apiKey = parseSingleLineString(value.apiKey, 'apiKey', API_KEY_MAX_LENGTH);
    }
  } catch {
    result.apiKey = '';
  }

  try {
    if (typeof value.model === 'string') {
      const model = parseSingleLineString(value.model, 'model', MODEL_MAX_LENGTH);
      result.model = model || SEARCH_DEFAULT_MODEL;
    }
  } catch {
    result.model = SEARCH_DEFAULT_MODEL;
  }

  try {
    if (value.dimensions !== undefined) {
      result.dimensions = parseDimensions(value.dimensions);
    }
  } catch {
    result.dimensions = SEARCH_DEFAULT_DIMENSIONS;
  }

  try {
    if (value.semanticEnabled !== undefined) {
      result.semanticEnabled = parseBoolean(value.semanticEnabled, 'semanticEnabled');
    }
  } catch {
    result.semanticEnabled = false;
  }

  if (result.semanticEnabled && (!result.baseUrl || !result.apiKey || !result.model)) {
    result.semanticEnabled = false;
  }

  return result;
}

export function maskSearchSetting(setting: SearchSetting): AdminSearchSetting {
  return {
    semanticEnabled: Boolean(setting.semanticEnabled),
    baseUrl: setting.baseUrl || '',
    apiKey: '',
    apiKeySet: Boolean(setting.apiKey),
    model: setting.model || SEARCH_DEFAULT_MODEL,
    dimensions: setting.dimensions || SEARCH_DEFAULT_DIMENSIONS,
  };
}
