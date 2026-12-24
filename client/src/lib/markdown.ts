import { Marked, Renderer, type Token, type Tokens } from 'marked';
import { mapTaskLines } from './taskSource';
import { MarkdownSource, lineStarts, lineAtOffset } from './markdownSource';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { CALLOUT_META, calloutIconSvg, type CalloutType } from './callout';

function escapeHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// KaTeX and the rare highlight.js grammars are large and most notes use
// neither. They load on first use; until then math shows as source and code
// is plain. Callers render again when the returned promise resolves.
let katex: typeof import('katex').default | null = null;
let allLanguages = false;
export function loadMarkdownExtras(src: string): Promise<unknown> | null {
  const jobs: Promise<unknown>[] = [];
  if (!katex && /\$\$[\s\S]+?\$\$/.test(src)) jobs.push(import('katex').then(m => { katex = m.default; }));
  if (!allLanguages && [...src.matchAll(/^[ \t>]*(?:`{3,}|~{3,})[ \t]*([^\s`]+)/gm)]
    .some(([, lang]) => lang !== 'mermaid' && !hljs.getLanguage(lang))) {
    // The full build registers its languages on the same hljs instance.
    jobs.push(import('highlight.js').then(() => { allLanguages = true; }));
  }
  return jobs.length ? Promise.all(jobs) : null;
}

// GitHub Alert: `> [!NOTE] Title` + `> body` lines -> a callout div with
// icon + label + optional title. Without this, marked renders a plain
// blockquote and the raw `[!NOTE]` marker shows (v0.8 bug). Only the 5
// valid types, uppercase only — anything else stays a normal blockquote,
// as on GitHub. Lines inside fenced code blocks are left untouched.
const ALERT_FIRST_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/;
function transformAlerts(src: MarkdownSource, marked: Marked, originalStarts: number[], taskLines: WeakMap<object, number>): MarkdownSource {
  const lines = src.text.split('\n');
  const starts = lineStarts(src.text);
  const replacements: { from: number; to: number; text: string }[] = [];
  let i = 0;
  let inFence = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^(?:\x60{3}|~~~)/.test(line)) { inFence = !inFence; i++; continue; }
    if (inFence) { i++; continue; }
    const m = line.match(ALERT_FIRST_RE);
    if (!m) { i++; continue; }
    const first = i;
    const type = m[1] as CalloutType;
    const title = m[2].trim();
    const body: string[] = [];
    i++;
    while (i < lines.length && /^>/.test(lines[i])) {
      body.push(lines[i].replace(/^> ?/, ''));
      i++;
    }
    while (body.length && body[body.length - 1].trim() === '') body.pop();
    const innerText = body.join('\n');
    const innerStarts = lineStarts(innerText);
    const innerTokens = marked.lexer(innerText, { ...marked.defaults, breaks: false });
    mapTaskLines(marked, innerTokens, innerText, offset => lineAtOffset(originalStarts, src.originalOffset(starts[first + lineAtOffset(innerStarts, offset)])), taskLines);
    const inner = marked.parser(innerTokens, { ...marked.defaults, breaks: false });
    const meta = CALLOUT_META[type];
    const rendered = '<div class="hn-alert hn-alert-' + type.toLowerCase() + '" data-alert="' + type + '">\n'
      + '<p class="hn-alert-title">' + calloutIconSvg(type) + '<span>' + meta.label + '</span>'
      + (title ? '<span class="hn-alert-usertitle">' + escapeHtml(title) + '</span>' : '') + '</p>\n'
      + (inner.trim() ? inner + '\n' : '') + '</div>\n';
    replacements.push({ from: starts[first], to: i < starts.length ? starts[i] - 1 : src.text.length, text: rendered });
  }
  return src.replace(replacements);
}

// Extract mermaid blocks before marked, render as placeholder divs (mermaid runs in component effect)
export function renderMarkdown(src: string): string {
  const normalized = src.replace(/\r\n?/g, '\n');
  const starts = lineStarts(normalized);
  const mermaidBlocks: string[] = [];
  let s = new MarkdownSource(normalized).replaceRegex(/```mermaid\n([\s\S]*?)```/g, (_m, code) => {
    mermaidBlocks.push(code);
    return `<div class="mermaid" data-mermaid-idx="${mermaidBlocks.length - 1}"></div>`;
  });
  // KaTeX block $$...$$
  s = s.replaceRegex(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => {
    if (!katex) return _m;
    try { return katex.renderToString(tex, { displayMode: true, throwOnError: false }); } catch { return tex; }
  });
  const taskLines = new WeakMap<object, number>();
  const renderer = {
    listitem(this: Renderer, item: Tokens.ListItem) {
      const html = Renderer.prototype.listitem.call(this, item);
      const line = taskLines.get(item);
      return item.task && line ? html.replace(/<input(?=[^>]*type="checkbox")/, '<input data-hn-task-line="' + line + '"') : html;
    },
    code({ text, lang }: any) {
      if (lang === 'mermaid') return text; // already handled
      const langOk = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      let html = ''; try { html = hljs.highlight(text, { language: langOk }).value; } catch { html = text.replace(/</g, '&lt;'); }
      return `<pre><code class="hljs language-${langOk}">${html}</code></pre>`;
    },
  };
  const marked = new Marked({ renderer: renderer as any, breaks: true, gfm: true });
  // GitHub Alerts must be transformed after marked.use so the inner
  // content is rendered with the same renderer (e.g. hljs code blocks).
  s = transformAlerts(s, marked, starts, taskLines);
  // Lex once with the same parser as rendering. Find raw top-level tokens
  // in source order; source positions survive preprocessing.
  const tokens = marked.lexer(s.text);
  mapTaskLines(marked, tokens, s.text, offset => lineAtOffset(starts, s.originalOffset(offset)), taskLines);
  const anchored: Token[] = [];
  let cursor = 0, lastLine = 0;
  for (const token of tokens) {
    const raw = token.raw || '';
    const offset = raw ? s.text.indexOf(raw, cursor) : -1;
    if (offset >= 0) {
      cursor = offset + raw.length;
      const line = lineAtOffset(starts, s.originalOffset(offset));
      if (token.type !== 'space' && token.type !== 'def' && line > lastLine) {
        const marker = '<span class="hn-source-anchor" aria-hidden="true" data-hn-source-line="' + line + '"></span>';
        anchored.push({ type: 'html', raw: marker, text: marker, block: true, pre: false });
        lastLine = line;
      }
    }
    anchored.push(token);
  }
  let html = marked.parser(anchored);
  // Restore mermaid content (marked may escape it; re-inject)
  html = html.replace(/<div class="mermaid" data-mermaid-idx="(\d+)"><\/div>/g, (_m, i) => {
    const code = mermaidBlocks[Number(i)] || '';
    const esc = code.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<pre class="mermaid">${esc}</pre>`;
  });
  // Inline KaTeX $...$ (skip code blocks roughly by doing after marked on text nodes is hard; do simple replace outside <pre>)
  return DOMPurify.sanitize(html, { ADD_TAGS: ['pre'], FORBID_TAGS: ['script', 'iframe', 'form', 'style'], FORBID_ATTR: ['onerror', 'onclick', 'onload'] });
}
export function extractWikiLinks(src: string): string[] {
  return [...new Set([...src.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1].trim()))];
}
