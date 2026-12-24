import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { MarkdownSource, lineStarts, lineAtOffset } from '../client/src/lib/markdownSource.ts';
import { interpolate, connectScrollSync, type ScrollPort } from '../client/src/lib/scrollSync.ts';
const src = new MarkdownSource('a\nlong\nb');
const mapped = src.replaceRegex(/long/g, () => 'one\ntwo\nthree');
assert.equal(lineAtOffset(lineStarts(src.text), mapped.originalOffset(mapped.text.indexOf('three'))), 2);
assert.equal(lineAtOffset(lineStarts(src.text), mapped.originalOffset(mapped.text.lastIndexOf('b'))), 3);
const pts = [{ line: 1, y: 0 }, { line: 5, y: 100 }, { line: 7, y: 900 }, { line: 12, y: 1000 }];
assert.equal(interpolate(pts, 6, 'line'), 500);
assert.equal(interpolate(pts, 500, 'y'), 6);
assert.equal(interpolate(pts, -1, 'line'), 0);
assert.equal(interpolate(pts, 100, 'line'), 1000);

const dom = new JSDOM('<!doctype html><body></body>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document });
const { loadMarkdownExtras, renderMarkdown } = await import('../client/src/lib/markdown.ts');
const fence = String.fromCharCode(96).repeat(3);
const fixture = ['# Intro', '', 'First paragraph', '', '| A | B |', '|---|---|', '| x | y |', '', fence+'mermaid', 'graph TD', 'A-->B', fence, '', '> [!NOTE] Title', '> body', '', '$$', 'x^2', '$$', '', '# End', '', 'Final paragraph'].join('\n');
const root = dom.window.document.createElement('div');
// Math and rare grammars load on first use: source first, then rendered.
root.innerHTML = renderMarkdown(fixture);
assert.ok(!root.querySelector('.katex') && root.textContent?.includes('x^2'), 'math stays readable until KaTeX loads');
const rare = fence + 'dockerfile\nFROM debian\n' + fence;
assert.ok(!renderMarkdown(rare).includes('hljs-keyword'));
assert.equal(loadMarkdownExtras('# Plain\n\n' + fence + 'rust\nfn main(){}\n' + fence), null, 'common notes need nothing extra');
await loadMarkdownExtras(fixture + '\n' + rare);
assert.equal(loadMarkdownExtras(fixture + '\n' + rare), null, 'extras load once');
assert.ok(renderMarkdown(rare).includes('hljs-keyword'));
root.innerHTML = renderMarkdown(fixture);
const lines = Array.from(root.querySelectorAll('[data-hn-source-line]'), e => Number(e.getAttribute('data-hn-source-line')));
for (const l of [1,3,5,9,14,17,21,23]) assert.ok(lines.includes(l), 'missing source line ' + l + ': ' + lines.join(','));
assert.equal(root.querySelector('table')?.rows.length, 2);
assert.ok(root.querySelector('.mermaid'));
assert.ok(root.querySelector('.hn-alert'));
assert.ok(root.querySelector('.katex'));
assert.equal(root.querySelector('h1:last-of-type')?.textContent, 'End');
assert.ok(!renderMarkdown('<script>alert(1)</script>').includes('<script'));
root.innerHTML = renderMarkdown('# Same\r\n\r\n[text][ref]\r\n\r\n[ref]: https://example.com\r\n\r\n# Same');
assert.equal(root.querySelector('a')?.getAttribute('href'), 'https://example.com');
assert.deepEqual(Array.from(root.querySelectorAll('h1'), x => x.textContent), ['Same','Same']);
assert.ok(root.querySelector('[data-hn-source-line="7"]'));
const long = Array.from({length: 300}, (_, i) => '# Section ' + i + '\n\ntext ' + i + '\n\n').join('');
root.innerHTML = renderMarkdown(long);
assert.ok(root.querySelector('[data-hn-source-line="1197"]'));

// Feedback suppression, direction reversal, coalescing and cleanup using
// mock geometry, without relying on JSDOM for real layout.
let next = 0;
const frames = new Map<number, FrameRequestCallback>();
const frame = { request: (cb: FrameRequestCallback) => { frames.set(++next, cb); return next; }, cancel: (id: number) => { frames.delete(id); } };
const flush = () => { const all = [...frames.values()]; frames.clear(); all.forEach(cb => cb(0)); };
function mockPort(scale: number) {
  const el = dom.window.document.createElement('div');
  Object.defineProperties(el, { scrollHeight: { value: 2000 }, clientHeight: { value: 100 } });
  let writes = 0, refresh: (() => void) | undefined;
  const port: ScrollPort = {
    element: el as unknown as HTMLElement,
    read: () => ({ line: el.scrollTop / scale + 1 }),
    write: loc => { writes++; el.scrollTop = (loc.line - 1) * scale; },
    observe: cb => { refresh = cb; return () => { refresh = undefined; }; },
  };
  return { port, el, writes: () => writes, redraw: () => refresh?.() };
}
const a = mockPort(10), b = mockPort(30);
const stop = connectScrollSync(a.port, b.port, frame); flush();
a.el.scrollTop = 100;
a.el.dispatchEvent(new dom.window.Event('wheel')); a.el.dispatchEvent(new dom.window.Event('scroll')); a.el.dispatchEvent(new dom.window.Event('scroll'));
assert.equal(frames.size, 1); flush(); assert.equal(b.el.scrollTop, 300);
const prior = a.writes();
b.el.dispatchEvent(new dom.window.Event('scroll')); b.el.dispatchEvent(new dom.window.Event('scroll'));
assert.equal(frames.size, 0); assert.equal(a.writes(), prior);
b.el.dispatchEvent(new dom.window.Event('wheel')); b.el.scrollTop = 600; b.el.dispatchEvent(new dom.window.Event('scroll')); flush();
assert.equal(a.el.scrollTop, 200);
a.redraw(); flush(); assert.equal(a.el.scrollTop, 200);
stop(); a.el.dispatchEvent(new dom.window.Event('scroll')); assert.equal(frames.size, 0);
console.log('UX-3 SCROLL SYNC PASS');
