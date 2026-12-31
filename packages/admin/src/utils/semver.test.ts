import { describe, expect, it } from 'vitest';
import { compareSemver } from './semver';

describe('compareSemver', () => {
  it('compares numeric segments instead of lexicographical strings', () => {
    expect(compareSemver('2.10.0', '2.2.0')).toBe(1);
    expect(compareSemver('2.2.0', '2.10.0')).toBe(-1);
    expect(compareSemver('v2.2.0', '2.2.0')).toBe(0);
    expect(compareSemver('2.2.1-beta.1', '2.2.0')).toBe(1);
  });
});
