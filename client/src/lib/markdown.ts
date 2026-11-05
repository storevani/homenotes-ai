import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import katex from 'katex';
import { CALLOUT_META, calloutIconSvg, type CalloutType } from './callout';

function escapeHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// GitHub Alert: `> [!NOTE] Title` + `> body` lines -> a callout div with
// icon + label + optional title. Without this, marked renders a plain
// blockquote and the raw `[!NOTE]` marker shows (v0.8 bug). Only the 5
// valid types, uppercase only — anything else stays a normal blockquote,
// as on GitHub. Lines inside fenced code blocks are left untouched.
const ALERT_FIRST_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/;
function transformAlerts(src: string): string {
  const lines = src.split('\n');
  const out: string[] = [];
  let i = 0;
  let inFence = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^(```|~~~)/.test(line)) { inFence = !inFence; out.push(line); i++; continue; }
    if (inFence) { out.push(line); i++; continue; }
    const m = line.match(ALERT_FIRST_RE);
    if (!m) { out.push(line); i++; continue; }
    const type = m[1] as CalloutType;
    const title = m[2].trim();
    const body: string[] = [];
    i++;
    while (i < lines.length && /^>/.test(lines[i])) {
      body.push(lines[i].replace(/^> ?/, ''));
      i++;
    }
    while (body.length && body[body.length - 1].trim() === '') body.pop();
    const inner = marked.parse(body.join('\n'), { gfm: true, breaks: false }) as string;
    const meta = CALLOUT_META[type];
    out.push(`<div class="hn-alert hn-alert-${type.toLowerCase()}" data-alert="${type}">`);
    out.push(`<p class="hn-alert-title">${calloutIconSvg(type)}<span>${meta.label}</span>${title ? `<span class="hn-alert-usertitle">${escapeHtml(title)}</span>` : ''}</p>`);
    if (inner.trim()) out.push(inner);
    out.push('</div>');
    out.push('');
  }
  return out.join('\n');
}

// Extract mermaid blocks before marked, render as placeholder divs (mermaid runs in component effect)
export function renderMarkdown(src: string): string {
  let mermaidBlocks: string[] = [];
  let s = src.replace(/```mermaid\n([\s\S]*?)```/g, (_m, code) => {
    mermaidBlocks.push(code);
    return `<div class="mermaid" data-mermaid-idx="${mermaidBlocks.length - 1}"></div>`;
  });
  // KaTeX block $$...$$
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => {
    try { return katex.renderToString(tex, { displayMode: true, throwOnError: false }); } catch { return tex; }
  });
  const renderer = {
    code({ text, lang }: any) {
      if (lang === 'mermaid') return text; // already handled
      const langOk = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      let html = ''; try { html = hljs.highlight(text, { language: langOk }).value; } catch { html = text.replace(/</g, '&lt;'); }
      return `<pre><code class="hljs language-${langOk}">${html}</code></pre>`;
    },
  };
  marked.use({ renderer: renderer as any, breaks: true, gfm: true });
  // GitHub Alerts must be transformed after marked.use so the inner
  // content is rendered with the same renderer (e.g. hljs code blocks).
  s = transformAlerts(s);
  let html = marked.parse(s, { async: false }) as string;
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
