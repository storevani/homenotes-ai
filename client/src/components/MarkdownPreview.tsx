import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtFileSize } from '../lib/types';
import { searchCandidates } from '../lib/search';
import { loadMarkdownExtras, renderMarkdown } from '../lib/markdown';
import { previewScrollPort, type ScrollPort } from '../lib/scrollSync';

let mermaidModule: Promise<typeof import('mermaid')> | null = null;
function loadMermaid() {
  if (!mermaidModule) {
    mermaidModule = import('mermaid').then((module) => {
      module.default.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' });
      return module;
    });
  }
  return mermaidModule;
}

type AttachmentMeta = { id: number; original_name: string; mime: string; size: number };

function fileKindLabel(mime: string, name: string): string {
  const m = String(mime || '').toLowerCase();
  if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'PDF';
  if (m.startsWith('text/') || /\.(txt|md)$/i.test(name)) return 'Văn bản';
  if (m.includes('zip') || /\.(zip|rar|7z|tar|gz)$/i.test(name)) return 'Lưu trữ';
  return 'File';
}

export default function MarkdownPreview({ markdown: source, dark, attachments = [], onToggleTask, searchRequest, onScrollPort }: {
  markdown: string; dark: boolean; attachments?: AttachmentMeta[]; onToggleTask?: (line: number, snapshot: string) => boolean;
  searchRequest?: { query: string; nonce: number; literal?: boolean; noAutoScroll?: boolean } | null;
  onScrollPort?: (port: ScrollPort | null) => void;
}) {
  // Rendering a long note takes longer than a key press. Wait for a pause in
  // typing, scaled to what the previous render cost. Everything below uses
  // the rendered text, so a checkbox click on an outdated preview is refused.
  const [markdown, setMarkdown] = useState(source);
  const renderCost = useRef(0);
  useEffect(() => {
    if (source === markdown) return;
    const timer = setTimeout(() => setMarkdown(source), Math.min(500, 80 + renderCost.current * 4));
    return () => clearTimeout(timer);
  }, [source, markdown]);
  const [extras, setExtras] = useState(0);
  useEffect(() => {
    let active = true;
    // Offline without the chunk: keep the plain version, retry on next edit.
    loadMarkdownExtras(markdown)?.then(() => { if (active) setExtras(n => n + 1); }, () => {});
    return () => { active = false; };
  }, [markdown]);
  const html = useMemo(() => {
    const start = performance.now();
    const result = renderMarkdown(markdown);
    renderCost.current = performance.now() - start;
    return result;
  }, [markdown, extras]);
  const ref = useRef<HTMLDivElement>(null);
  const lineCount = useMemo(() => markdown.split(/\r\n?|\n/).length, [markdown]);
  const lineCountRef = useRef(lineCount); lineCountRef.current = lineCount;
  useEffect(() => {
    if (!ref.current || !onScrollPort) return;
    onScrollPort(previewScrollPort(ref.current, () => lineCountRef.current));
    return () => onScrollPort(null);
  }, [onScrollPort]);
  const [copied, setCopied] = useState(false);
  const onToggleTaskRef = useRef(onToggleTask); onToggleTaskRef.current = onToggleTask;
  const attachmentsRef = useRef(attachments); attachmentsRef.current = attachments;

  useEffect(() => {
    const el = ref.current; if (!el) return;
    // Copy-code buttons on <pre> blocks (idempotent via data attr).
    el.querySelectorAll('pre').forEach(pre => {
      if (pre.querySelector('.code-copy-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.textContent = 'Copy';
      btn.addEventListener('click', async () => {
        const code = pre.querySelector('code')?.innerText ?? pre.innerText;
        try { await navigator.clipboard.writeText(code); btn.textContent = 'Đã copy'; setCopied(true); setTimeout(() => { btn.textContent = 'Copy'; }, 1500); } catch {}
      });
      pre.appendChild(btn);
    });
    // Non-image attachments: replace the plain link with an attachment card
    // (icon, name, size, download). Image embeds are left as <img>.
    // Exclude the card's own download link (.hn-attach-dl): this effect
    // also re-runs on theme change without React re-rendering the HTML,
    // and replacing the download link would nest cards inside cards.
    const byId = new Map(attachmentsRef.current.map(a => [a.id, a]));
    el.querySelectorAll<HTMLAnchorElement>('a[href^="/api/attachments/"]:not(.hn-attach-dl)').forEach(a => {
      const m = a.getAttribute('href')?.match(/\/api\/attachments\/(\d+)\/download/);
      if (!m) return;
      const att = byId.get(Number(m[1]));
      const name = att?.original_name || a.textContent || 'File đính kèm';
      const card = document.createElement('div');
      card.className = 'hn-attach-card';
      const icon = document.createElement('span');
      icon.className = 'hn-attach-icon';
      icon.textContent = fileKindLabel(att?.mime || '', name).slice(0, 1);
      const meta = document.createElement('span');
      meta.className = 'hn-attach-meta';
      const title = document.createElement('span');
      title.className = 'hn-attach-name';
      title.textContent = name;
      const sub = document.createElement('span');
      sub.className = 'hn-attach-sub';
      sub.textContent = `${fileKindLabel(att?.mime || '', name)}${att ? ` · ${fmtFileSize(att.size)}` : ''}`;
      meta.append(title, sub);
      const dl = document.createElement('a');
      dl.className = 'hn-attach-dl';
      dl.href = a.getAttribute('href') || '#';
      dl.textContent = 'Tải xuống';
      card.append(icon, meta, dl);
      a.replaceWith(card);
    });
    // Legacy notes where a non-image file was inserted as `![...](...)`:
    // the <img> errors out — swap it for the same attachment card.
    el.querySelectorAll<HTMLImageElement>('img[src^="/api/attachments/"]').forEach(img => {
      const onErr = () => {
        const m = img.getAttribute('src')?.match(/\/api\/attachments\/(\d+)\/download/);
        if (!m) return;
        const att = byId.get(Number(m[1]));
        if (att && String(att.mime || '').startsWith('image/')) return; // real image, transient error
        const name = att?.original_name || img.alt || 'File đính kèm';
        const card = document.createElement('div');
        card.className = 'hn-attach-card';
        const icon = document.createElement('span');
        icon.className = 'hn-attach-icon';
        icon.textContent = fileKindLabel(att?.mime || '', name).slice(0, 1);
        const meta = document.createElement('span');
        meta.className = 'hn-attach-meta';
        const title = document.createElement('span');
        title.className = 'hn-attach-name';
        title.textContent = name;
        const sub = document.createElement('span');
        sub.className = 'hn-attach-sub';
        sub.textContent = `${fileKindLabel(att?.mime || '', name)}${att ? ` · ${fmtFileSize(att.size)}` : ''}`;
        meta.append(title, sub);
        const dl = document.createElement('a');
        dl.className = 'hn-attach-dl';
        dl.href = `/api/attachments/${m[1]}/download`;
        dl.textContent = 'Tải xuống';
        card.append(icon, meta, dl);
        img.replaceWith(card);
      };
      img.addEventListener('error', onErr, { once: true });
      if (img.complete && img.naturalWidth === 0) onErr();
    });
    // Mermaid diagrams.
    const t = setTimeout(async () => {
      const nodes = el.querySelectorAll('.mermaid');
      if (nodes.length === 0) return;
      try { const { default: mermaid } = await loadMermaid(); await mermaid.run({ nodes: nodes as any }); } catch {}
    }, 50);
    return () => clearTimeout(t);
  }, [html, dark]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(cb => {
      cb.disabled = !onToggleTask || !cb.hasAttribute('data-hn-task-line');
    });
    const change = (event: Event) => {
      const cb = event.target;
      if (!(cb instanceof HTMLInputElement) || cb.type !== 'checkbox') return;
      if (!onToggleTaskRef.current?.(Number(cb.dataset.hnTaskLine), markdown)) cb.checked = !cb.checked;
    };
    root.addEventListener('change', change);
    return () => root.removeEventListener('change', change);
  }, [html, markdown, onToggleTask]);

  useEffect(() => {
    const root = ref.current;
    if (!root || !searchRequest?.query) return;
    const candidates = (searchRequest.literal ? [searchRequest.query] : searchCandidates(searchRequest.query)).map(value => ({
      value,
      lower: value.toLocaleLowerCase('vi-VN'),
    }));
    if (candidates.length === 0) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const parent = node.parentElement;
      if (node.data.trim() && parent && !parent.closest('button, script, style, .code-copy-btn')) textNodes.push(node);
    }

    let firstHit: HTMLElement | null = null;
    for (const node of textNodes) {
      const text = node.data;
      const lower = text.toLocaleLowerCase('vi-VN');
      let cursor = 0;
      let changed = false;
      const fragment = document.createDocumentFragment();
      while (cursor < text.length) {
        let next: { index: number; length: number } | null = null;
        for (const candidate of candidates) {
          const index = lower.indexOf(candidate.lower, cursor);
          if (index >= 0 && (!next || index < next.index || (index === next.index && candidate.value.length > next.length))) {
            next = { index, length: candidate.value.length };
          }
        }
        if (!next) break;
        changed = true;
        if (next.index > cursor) fragment.append(text.slice(cursor, next.index));
        const mark = document.createElement('mark');
        mark.className = 'hn-search-hit';
        mark.textContent = text.slice(next.index, next.index + next.length);
        fragment.append(mark);
        if (!firstHit) firstHit = mark;
        cursor = next.index + next.length;
      }
      if (!changed) continue;
      if (cursor < text.length) fragment.append(text.slice(cursor));
      node.replaceWith(fragment);
    }
    if (!searchRequest.noAutoScroll) firstHit?.scrollIntoView({ block: 'center', behavior: 'smooth' });

    return () => {
      root.querySelectorAll('mark.hn-search-hit').forEach(mark => mark.replaceWith(document.createTextNode(mark.textContent || '')));
      root.normalize();
    };
  }, [html, searchRequest?.query, searchRequest?.nonce, searchRequest?.literal, searchRequest?.noAutoScroll]);

  return (
    <div ref={ref} className="flex-1 overflow-auto bg-surface">
      <div className="hn-preview prose max-w-[780px] mx-auto px-5 sm:px-8 py-6" dangerouslySetInnerHTML={{ __html: html }} />
      {copied && <span className="sr-only">Đã copy code</span>}
    </div>
  );
}
