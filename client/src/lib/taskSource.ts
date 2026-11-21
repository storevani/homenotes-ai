import type { Marked, Token } from 'marked';
// Match only parser-recognized task items within their enclosing source
// block. If a code sample or another construct makes the match ambiguous,
// leave that group disabled rather than editing an unrelated line.
const taskLine = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)(.*)$/;
function signature(line: string): string | null {
  const m = line.match(taskLine);
  return m ? m[2].toLowerCase() + '\0' + m[3].trim() : null;
}
export function mapTaskLines(marked: Marked, tokens: Token[], text: string, sourceLine: (offset: number) => number, targets: WeakMap<object, number>) {
  let cursor = 0;
  for (const token of tokens) {
    const raw = token.raw || '';
    const offset = raw ? text.indexOf(raw, cursor) : -1;
    if (offset < 0) continue;
    cursor = offset + raw.length;
    const candidates = new Map<string, number[]>();
    let pos = offset;
    for (const line of raw.split('\n')) {
      const sig = signature(line);
      if (sig !== null) { const list = candidates.get(sig) || []; list.push(sourceLine(pos)); candidates.set(sig, list); }
      pos += line.length + 1;
    }
    const items = new Map<string, object[]>();
    marked.walkTokens([token], t => {
      if (t.type !== 'list_item' || !(t as any).task) return;
      const sig = signature(t.raw.split('\n')[0]);
      if (sig !== null) { const list = items.get(sig) || []; list.push(t); items.set(sig, list); }
    });
    for (const [sig, group] of items) {
      const matches = candidates.get(sig);
      if (matches && matches.length === group.length && new Set(matches).size === matches.length)
        group.forEach((item, i) => targets.set(item, matches[i]));
    }
  }
}
export function toggleTaskAtLine(source: string, line: number): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  const parts = source.split(/(\r\n|\r|\n)/);
  const idx = (line - 1) * 2;
  const match = parts[idx]?.match(taskLine);
  if (!match) return null;
  parts[idx] = match[1] + '[' + (match[2] === ' ' ? 'x' : ' ') + ']' + match[3];
  return parts.join('');
}
