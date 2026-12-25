import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import dayjs from './dayjs';
import { formatTimes, getRecentTimeDes, getTime } from '../services/van-blog/tool';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_FILE_EXT = /\.(js|jsx|ts|tsx)$/;
const TEST_FILE_PATTERN = /\.(test|spec)\.(js|jsx|ts|tsx)$/;

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '.umi' || entry === '.umi-production' || entry === 'node_modules') {
      continue;
    }
    const fullPath = path.join(dir, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (SOURCE_FILE_EXT.test(entry) && !TEST_FILE_PATTERN.test(entry)) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('admin dayjs utilities and migration guards', () => {
  it('parses custom time formats used by pickers', () => {
    const midnight = dayjs('00:00:00', 'HH:mm:ss');
    expect(midnight.isValid()).toBe(true);
    expect(midnight.format('HH:mm:ss')).toBe('00:00:00');

    const backupTime = dayjs('03:30', 'HH:mm');
    expect(backupTime.isValid()).toBe(true);
    expect(backupTime.format('HH:mm')).toBe('03:30');
  });

  it('formats zh-cn relative times for moments', () => {
    const twoMinutesAgo = dayjs().subtract(2, 'minute').locale('zh-cn').fromNow();
    expect(twoMinutesAgo).toContain('分钟前');
  });

  it('preserves van-blog tool time formatting helpers', () => {
    expect(getTime('')).toBe('-');
    expect(getTime('2026-08-31T12:34:56')).toBe('2026-08-31 12:34:56');
    expect(formatTimes('2026-08-31T12:34:56')).toBe('2026-08-31 12:34:56');
    expect(getRecentTimeDes('')).toBe('-');
    expect(getRecentTimeDes(dayjs().subtract(30, 'second').toISOString())).toMatch(/秒前$/);
  });

  it('has no moment imports or deprecated Modal destroyOnClose usages left in admin src', () => {
    const sourceFiles = collectSourceFiles(SRC_ROOT);
    const momentImports: string[] = [];
    const destroyOnCloseUsages: string[] = [];

    for (const filePath of sourceFiles) {
      const content = readFileSync(filePath, 'utf8');
      const relative = path.relative(SRC_ROOT, filePath);
      if (/from\s+['"]moment(?:\/[^'"]*)?['"]/.test(content) || /require\(['"]moment(?:\/[^'"]*)?['"]\)/.test(content)) {
        momentImports.push(relative);
      }
      if (/\bdestroyOnClose\b/.test(content)) {
        destroyOnCloseUsages.push(relative);
      }
    }

    expect(momentImports).toEqual([]);
    expect(destroyOnCloseUsages).toEqual([]);
  });
});
