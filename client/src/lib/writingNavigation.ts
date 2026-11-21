import { Marked, type Tokens } from 'marked';
import { lineStarts, lineAtOffset } from './markdownSource';
export type Heading = { line: number; depth: number; title: string };
export type FindMatch = { from: number; to: number };
export type FindRequest = { query: string; index: number };
export function clampSplit(value: number): number { return Number.isFinite(value) ? Math.max(25, Math.min(75, value)) : 50; }
export function clampFont(value: number): number { return Number.isFinite(value) ? Math.max(12, Math.min(24, Math.round(value))) : 14; }
export function readPreference(key: string, fallback: number, clamp: (value: number) => number): number {
  try { const value = localStorage.getItem(key); return value === null || !value.trim() ? fallback : clamp(Number(value)); } catch { return fallback; }
}
export function savePreference(key: string, value: number) { try { localStorage.setItem(key, String(value)); } catch {} }
export function headingsOf(markdown: string): Heading[] {
  const text = markdown.replace(/\r\n?/g, '\n'), starts = lineStarts(text);
  const headings: Heading[] = [];
  let cursor = 0;
  for (const token of new Marked({ gfm: true }).lexer(text)) {
    const offset = token.raw ? text.indexOf(token.raw, cursor) : -1;
    if (offset < 0) continue;
    cursor = offset + token.raw.length;
    if (token.type === 'heading') {
      const heading = token as Tokens.Heading;
      headings.push({ line: lineAtOffset(starts, offset), depth: heading.depth, title: heading.text || '(Không tiêu đề)' });
    }
  }
  return headings;
}
export function headingAt(headings: Heading[], line: number): number | null {
  let active = headings[0]?.line ?? null;
  for (const heading of headings) { if (heading.line > line) break; active = heading.line; }
  return active;
}
export function findLiteralMatches(text: string, query: string, cap = 5000): FindMatch[] {
  if (!query) return [];
  const escaped = Array.from(query).map(char => '\\^$.*+?()[]{}|'.includes(char) ? '\\' + char : char).join('');
  const re = new RegExp(escaped, 'giu');
  const result: FindMatch[] = [];
  for (const match of text.matchAll(re)) {
    result.push({ from: match.index!, to: match.index! + match[0].length });
    if (result.length >= cap) break;
  }
  return result;
}
export function cycleIndex(index: number, delta: number, count: number): number {
  return count > 0 ? ((index + delta) % count + count) % count : 0;
}
