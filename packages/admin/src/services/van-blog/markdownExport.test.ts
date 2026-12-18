import { describe, expect, it } from 'vitest';
import { parseObjToMarkdown } from './markdownExport';

describe('parseObjToMarkdown', () => {
  it('formats frontmatter fields, ISO dates, tags, and markdown body', () => {
    const markdown = parseObjToMarkdown({
      title: 'Perf Guide',
      categories: ['Engineering'],
      category: 'Engineering',
      tags: ['vite', 'umi'],
      top: 1,
      updatedAt: '2026-12-18T10:00:00.000Z',
      createdAt: '2026-12-17T10:00:00.000Z',
      hidden: false,
      password: '',
      content: '# Hello World',
    });

    expect(markdown).toBe(
      [
        '---',
        'title: Perf Guide',
        'categories: Engineering',
        'category: Engineering',
        'tags: vite,umi',
        'top: 1',
        'updatedAt: 2026-12-18T10:00:00.000Z',
        'createdAt: 2026-12-17T10:00:00.000Z',
        '---',
        '',
        '# Hello World',
      ].join('\n'),
    );
  });

  it('omits empty tags and preserves invalid timestamps without throwing', () => {
    const markdown = parseObjToMarkdown({
      title: 'Draft Note',
      tags: [],
      createdAt: 'not-a-date',
      content: 'Body text',
    });

    expect(markdown).toBe(
      ['---', 'title: Draft Note', 'createdAt: not-a-date', '---', '', 'Body text'].join('\n'),
    );
  });
});
