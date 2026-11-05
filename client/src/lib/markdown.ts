import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js';
import katex from 'katex';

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
