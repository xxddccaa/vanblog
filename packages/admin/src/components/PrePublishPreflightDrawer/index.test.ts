import { describe, expect, it } from 'vitest';
import { analyzePreflight, countContentWords } from './index';

describe('PrePublishPreflightDrawer analyzer', () => {
  it('counts CJK characters and Latin words accurately while excluding code fences', () => {
    const content = [
      '# Hello World',
      '这是一段测试文本 with 3 words.',
      '```ts',
      'const ignored = "should not count";',
      '```',
    ].join('\n');
    // "Hello"(1) + "World"(1) + 8 CJK chars + "with"(1) + "3"(1) + "words"(1) = 13
    expect(countContentWords(content)).toBe(13);
  });

  it('flags missing metadata and malformed Markdown links while passing clean posts', () => {
    const warnReport = analyzePreflight({
      title: '',
      content: 'Visit [Broken]() and [Unsafe](javascript:alert(1)) and ![Pic](relative-no-slash.png)',
      contentFormat: 'markdown',
      summary: '',
      coverImage: '',
      tags: [],
      categories: [],
    });

    expect(warnReport.warningCount).toBe(6);
    expect(warnReport.linkCount).toBe(2);
    expect(warnReport.imageCount).toBe(1);
    const linksIssue = warnReport.issues.find((i) => i.id === 'links');
    expect(linksIssue?.level).toBe('warning');
    expect(linksIssue?.detail).toContain('地址为空');
    expect(linksIssue?.detail).toContain('不安全协议');

    const cleanReport = analyzePreflight({
      title: 'Clean Post',
      content: 'Check [Docs](https://example.com) and ![Cover](/static/img/a.webp)',
      contentFormat: 'markdown',
      summary: 'Short clean summary.',
      coverImage: '/static/img/cover.webp',
      tags: ['TypeScript'],
      categories: ['Engineering'],
    });
    expect(cleanReport.warningCount).toBe(0);
  });
});
