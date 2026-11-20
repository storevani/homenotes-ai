// Offset map for preprocessing Markdown. Generated spans map to the original
// block's first character; unchanged spans retain their exact source offsets.
type Span = { start: number; end: number; original: number; linear: boolean };
type Replacement = { from: number; to: number; text: string };
export class MarkdownSource {
  constructor(readonly text: string, readonly spans: Span[] = [{ start: 0, end: text.length, original: 0, linear: true }]) {}
  originalOffset(from: number): number {
    let low = 0, high = this.spans.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1, s = this.spans[mid];
      if (from < s.start) high = mid - 1;
      else if (from >= s.end) low = mid + 1;
      else return s.original + (s.linear ? from - s.start : 0);
    }
    const last = this.spans[this.spans.length - 1];
    return last ? last.original + (last.linear ? last.end - last.start : 0) : 0;
  }
  replace(replacements: Replacement[]): MarkdownSource {
    const parts: string[] = [], spans: Span[] = [];
    let cursor = 0, length = 0, index = 0;
    const copy = (from: number, to: number) => {
      if (from >= to) return;
      parts.push(this.text.slice(from, to));
      while (index < this.spans.length && this.spans[index].end <= from) index++;
      for (let i = index; i < this.spans.length; i++) {
        const s = this.spans[i];
        if (s.start >= to) break;
        const a = Math.max(from, s.start), b = Math.min(to, s.end);
        if (b > a) spans.push({ start: length + a - from, end: length + b - from,
          original: s.original + (s.linear ? a - s.start : 0), linear: s.linear });
      }
      length += to - from;
    };
    for (const r of replacements) {
      if (r.from < cursor || r.to < r.from || r.to > this.text.length) throw new Error('Invalid Markdown source replacement');
      copy(cursor, r.from);
      if (r.text) {
        parts.push(r.text);
        spans.push({ start: length, end: length + r.text.length, original: this.originalOffset(r.from), linear: false });
        length += r.text.length;
      }
      cursor = r.to;
    }
    copy(cursor, this.text.length);
    return new MarkdownSource(parts.join(''), spans);
  }
  replaceRegex(re: RegExp, render: (...match: string[]) => string): MarkdownSource {
    return this.replace(Array.from(this.text.matchAll(re), m => ({
      from: m.index!, to: m.index! + m[0].length, text: render(...m),
    })));
  }
}
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}
export function lineAtOffset(starts: number[], offset: number): number {
  let lo = 0, hi = starts.length;
  while (lo + 1 < hi) { const mid = (lo + hi) >>> 1; if (starts[mid] <= offset) lo = mid; else hi = mid; }
  return lo + 1;
}
