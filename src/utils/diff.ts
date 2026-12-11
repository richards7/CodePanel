export interface DiffLine {
  type: 'context' | 'added' | 'removed';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  text: string;
}

/**
 * Computes a clean line-by-line diff between original and fixed code using LCS.
 */
export function computeLineDiff(original: string, fixed: string): DiffLine[] {
  const a = original.split('\n');
  const b = fixed.split('\n');
  const m = a.length;
  const n = b.length;

  // Safeguard against extremely large inputs in the browser
  if (m * n > 250000) {
    return [
      ...a.map((text, idx) => ({
        type: 'removed' as const,
        oldLineNumber: idx + 1,
        newLineNumber: null,
        text,
      })),
      ...b.map((text, idx) => ({
        type: 'added' as const,
        oldLineNumber: null,
        newLineNumber: idx + 1,
        text,
      })),
    ];
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({
        type: 'context',
        oldLineNumber: i + 1,
        newLineNumber: j + 1,
        text: a[i],
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({
        type: 'removed',
        oldLineNumber: i + 1,
        newLineNumber: null,
        text: a[i],
      });
      i++;
    } else {
      result.push({
        type: 'added',
        oldLineNumber: null,
        newLineNumber: j + 1,
        text: b[j],
      });
      j++;
    }
  }

  while (i < m) {
    result.push({
      type: 'removed',
      oldLineNumber: i + 1,
      newLineNumber: null,
      text: a[i],
    });
    i++;
  }

  while (j < n) {
    result.push({
      type: 'added',
      oldLineNumber: null,
      newLineNumber: j + 1,
      text: b[j],
    });
    j++;
  }

  return result;
}
