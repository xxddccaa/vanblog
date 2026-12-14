import { BadRequestException } from '@nestjs/common';
import {
  assertValidContentFormat,
  CONTENT_FORMATS,
  normalizeContentFormat,
} from './content-format';

describe('contentFormat helpers', () => {
  it('exposes the supported format tuple', () => {
    expect(CONTENT_FORMATS).toEqual(['markdown', 'html']);
  });

  it('normalizes missing or unknown values to markdown while preserving html', () => {
    expect(normalizeContentFormat('html')).toBe('html');
    expect(normalizeContentFormat('markdown')).toBe('markdown');
    expect(normalizeContentFormat(undefined)).toBe('markdown');
    expect(normalizeContentFormat(null)).toBe('markdown');
    expect(normalizeContentFormat('')).toBe('markdown');
    expect(normalizeContentFormat('HTML')).toBe('markdown');
    expect(normalizeContentFormat('xml')).toBe('markdown');
    expect(normalizeContentFormat(123)).toBe('markdown');
  });

  it('validates explicit contentFormat values and rejects unsupported formats', () => {
    expect(assertValidContentFormat(undefined)).toBeUndefined();
    expect(assertValidContentFormat('markdown')).toBe('markdown');
    expect(assertValidContentFormat('html')).toBe('html');

    for (const invalid of [null, '', 'HTML', 'mdx', 'json', 42, {}]) {
      expect(() => assertValidContentFormat(invalid)).toThrow(BadRequestException);
    }
  });
});
