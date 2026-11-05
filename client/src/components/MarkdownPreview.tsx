import { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';

mermaid.initialize({ startOnLoad: false, theme: 'neutral' });

export default function MarkdownPreview({ html, dark }: { html: string; dark: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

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
    // Mermaid diagrams.
    const t = setTimeout(async () => {
      try { await mermaid.run({ nodes: el.querySelectorAll('.mermaid') as any }); } catch {}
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
