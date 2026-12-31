export function compareSemver(current: string, target: string): number {
  const parse = (raw: string) =>
    String(raw || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const parsed = Number.parseInt(part, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });

  const left = parse(current);
  const right = parse(target);
  const maxLength = Math.max(left.length, right.length, 3);

  for (let i = 0; i < maxLength; i += 1) {
    const a = left[i] ?? 0;
    const b = right[i] ?? 0;
    if (a !== b) {
      return a > b ? 1 : -1;
    }
  }
  return 0;
}
