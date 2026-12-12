import { describe, expect, it } from 'vitest';
import { computeLineDiff } from './diff';

describe('computeLineDiff', () => {
  it('computes equal, removed, and added lines cleanly', () => {
    const lines = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
    expect(lines).toEqual([
      { type: 'equal', text: 'a', beforeLine: 1, afterLine: 1 },
      { type: 'remove', text: 'b', beforeLine: 2, afterLine: null },
      { type: 'add', text: 'b2', beforeLine: null, afterLine: 2 },
      { type: 'equal', text: 'c', beforeLine: 3, afterLine: 3 },
      { type: 'add', text: 'd', beforeLine: null, afterLine: 4 },
    ]);
  });

  it('handles large inputs via prefix/suffix fallback without crashing', () => {
    const before = Array.from({ length: 600 }, (_, idx) => `line-${idx}`).join('\n');
    const after = Array.from({ length: 600 }, (_, idx) =>
      idx === 300 ? 'line-changed' : `line-${idx}`,
    ).join('\n');
    const lines = computeLineDiff(before, after);
    expect(lines.some((item) => item.type === 'remove' && item.text === 'line-300')).toBe(true);
    expect(lines.some((item) => item.type === 'add' && item.text === 'line-changed')).toBe(true);
  });
});
