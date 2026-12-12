export type DiffLineType = 'equal' | 'add' | 'remove';

export interface DiffLineItem {
  type: DiffLineType;
  text: string;
  beforeLine: number | null;
  afterLine: number | null;
}

const MAX_LCS_CELLS = 200_000;

export function computeLineDiff(beforeText: string, afterText: string): DiffLineItem[] {
  const beforeLines = String(beforeText || '').split('\n');
  const afterLines = String(afterText || '').split('\n');
  const n = beforeLines.length;
  const m = afterLines.length;

  // Guard browser responsiveness on huge documents by falling back to linear block comparison.
  if (n * m > MAX_LCS_CELLS) {
    const result: DiffLineItem[] = [];
    let prefix = 0;
    while (prefix < n && prefix < m && beforeLines[prefix] === afterLines[prefix]) {
      result.push({
        type: 'equal',
        text: beforeLines[prefix],
        beforeLine: prefix + 1,
        afterLine: prefix + 1,
      });
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < n - prefix &&
      suffix < m - prefix &&
      beforeLines[n - 1 - suffix] === afterLines[m - 1 - suffix]
    ) {
      suffix += 1;
    }
    for (let i = prefix; i < n - suffix; i += 1) {
      result.push({
        type: 'remove',
        text: beforeLines[i],
        beforeLine: i + 1,
        afterLine: null,
      });
    }
    for (let j = prefix; j < m - suffix; j += 1) {
      result.push({
        type: 'add',
        text: afterLines[j],
        beforeLine: null,
        afterLine: j + 1,
      });
    }
    for (let s = suffix; s > 0; s -= 1) {
      result.push({
        type: 'equal',
        text: beforeLines[n - s],
        beforeLine: n - s + 1,
        afterLine: m - s + 1,
      });
    }
    return result;
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const diff: DiffLineItem[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      diff.push({
        type: 'equal',
        text: beforeLines[i],
        beforeLine: i + 1,
        afterLine: j + 1,
      });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({
        type: 'remove',
        text: beforeLines[i],
        beforeLine: i + 1,
        afterLine: null,
      });
      i += 1;
    } else {
      diff.push({
        type: 'add',
        text: afterLines[j],
        beforeLine: null,
        afterLine: j + 1,
      });
      j += 1;
    }
  }
  while (i < n) {
    diff.push({
      type: 'remove',
      text: beforeLines[i],
      beforeLine: i + 1,
      afterLine: null,
    });
    i += 1;
  }
  while (j < m) {
    diff.push({
      type: 'add',
      text: afterLines[j],
      beforeLine: null,
      afterLine: j + 1,
    });
    j += 1;
  }
  return diff;
}
