import { useEffect, useRef, useState } from 'react';
import { fmtFileSize } from '../lib/types';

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

export default function MarkdownPreview({ html, dark, attachments = [], onToggleTask }: {
  html: string; dark: boolean; attachments?: AttachmentMeta[]; onToggleTask?: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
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
    // Task-list checkboxes: make them interactive (marked renders them
    // disabled). Clicking toggles the Nth `- [ ]` / `- [x]` line in source.
    const boxes = Array.from(el.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"], .task-list-item > input[type="checkbox"]'));
    boxes.forEach((cb, i) => {
      cb.removeAttribute('disabled');
      cb.addEventListener('change', () => onToggleTaskRef.current?.(i));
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

  return (
    <div ref={ref} className="flex-1 overflow-auto bg-surface">
      <div className="hn-preview prose max-w-[780px] mx-auto px-5 sm:px-8 py-6" dangerouslySetInnerHTML={{ __html: html }} />
      {copied && <span className="sr-only">Đã copy code</span>}
    </div>
  );
}
