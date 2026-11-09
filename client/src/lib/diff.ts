export type DiffLine = { kind: 'same' | 'add' | 'remove'; text: string };

function fallbackDiff(before: string[], after: string[]): DiffLine[] {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < before.length - prefix && suffix < after.length - prefix
    && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  return [
    ...before.slice(0, prefix).map(text => ({ kind: 'same' as const, text })),
    ...before.slice(prefix, before.length - suffix).map(text => ({ kind: 'remove' as const, text })),
    ...after.slice(prefix, after.length - suffix).map(text => ({ kind: 'add' as const, text })),
    ...before.slice(before.length - suffix).map(text => ({ kind: 'same' as const, text })),
  ];
}

export function diffLines(beforeText: string, afterText: string): DiffLine[] {
  const before = beforeText.split(/\r?\n/);
  const after = afterText.split(/\r?\n/);
  if (before.length * after.length > 200_000) return fallbackDiff(before, after);

  const table = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      result.push({ kind: 'same', text: before[i] }); i += 1; j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      result.push({ kind: 'remove', text: before[i] }); i += 1;
    } else {
      result.push({ kind: 'add', text: after[j] }); j += 1;
    }
  }
  while (i < before.length) result.push({ kind: 'remove', text: before[i++] });
  while (j < after.length) result.push({ kind: 'add', text: after[j++] });
  return result;
}
