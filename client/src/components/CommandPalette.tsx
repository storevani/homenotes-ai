import { useEffect, useRef, useState } from 'react';
import { Search, Plus, FileText, Folder, Sun, Moon, Monitor, Palette, Shield, Trash2, Star, Pin, Clock, X, PenLine, ListChecks } from 'lucide-react';
import { api } from '../lib/api';
import { readCopy, sameOwner, serverUnavailable, type DeviceOwner } from '../lib/deviceCopy';
import { getOfflineDrafts, getOfflineUser, getOfflineNote } from '../lib/offline';
import { useDialogFocus } from '../lib/dialogFocus';
import type { Note, Notebook } from '../lib/types';
import { plainPreview } from '../lib/types';
import { themes, type ThemeId } from '../lib/themes';

type Item = { kind: 'action' | 'note' | 'notebook'; id: string; title: string; hint: string; run: () => void };

const normalize = (text: string) => text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');

async function localIndex(user: DeviceOwner) {
  const copy = user.syncScope && await readCopy(user);
  if (!copy || !sameOwner(user,getOfflineUser())) throw new Error('Chưa có bản sao');
  const drafts = new Map(getOfflineDrafts(user.id).map(item => [item.noteId,item]));
  return copy.notes.filter(note => !note.deleted_at).map(note => {
    const draft = drafts.get(note.id);
    const recent = getOfflineNote(user.id,note.id);
    const current = recent && recent.revision >= note.revision ? recent : note;
    const value = draft ? {...current, title:draft.title, content:draft.content, tags:draft.tags.split(',')} : current;
    return { note:value, title:normalize(value.title), text:normalize([value.title,...value.tags,value.content].join(' ')) };
  });
}

export default function CommandPalette({ open, user, onClose, onSelectNote, onCreateNote, onQuickCapture, onOpenTasks, onGoFilter, onGoNotebook, onSetTheme, onOpenSecurity, notebooks }: {
  user: DeviceOwner;
  open: boolean; onClose: () => void; onSelectNote: (n: Note, query: string) => void; onCreateNote: () => void;
  onQuickCapture: () => void; onOpenTasks: () => void;
  onGoFilter: (f: '' | 'recent' | 'favorites' | 'pinned' | 'trash') => void; onGoNotebook: (id: number | null) => void;
  onSetTheme: (t: ThemeId) => void; onOpenSecurity: () => void; notebooks: Notebook[];
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Note[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [local, setLocal] = useState(false);
  const index = useRef<ReturnType<typeof localIndex> | null>(null);
  const [idx, setIdx] = useState(0);
  const [retry, setRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef, onClose);
  useEffect(() => { resultsRef.current?.querySelector<HTMLElement>('[data-active-result="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [idx, results, q]);

  useEffect(() => { if (open) { setQ(''); setResults([]); setSearching(false); setSearchError(false); setIdx(0); inputRef.current?.focus(); } }, [open ]);
  useEffect(() => {
    setLocal(false);
    if (!open || !q.trim()) { setResults([]); setSearching(false); setSearchError(false); return; }
    const controller = new AbortController();
    let cancelled = false;
    setSearching(true);
    setResults([]); setIdx(0);
    setSearchError(false);
    const t = setTimeout(async () => {
      try {
        if (navigator.onLine) {
          try {
            const data = await api('/api/notes?q=' + encodeURIComponent(q.trim()), {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(4000)])});
            if (!cancelled) { setResults(data.slice(0, 30)); setIdx(0); }
            return;
          } catch (error) { if (cancelled || !serverUnavailable(error)) throw error; }
        }
        index.current ??= localIndex(user);
        const entries = await index.current;
        if (cancelled || !sameOwner(user,getOfflineUser())) return;
        const terms = normalize(q.trim()).split(/\s+/);
        const matches = entries.filter(entry => terms.every(term => entry.text.includes(term)));
        const titleHit = (title: string) => Number(terms.every(term => title.includes(term)));
        matches.sort((left,right) => titleHit(right.title) - titleHit(left.title));
        setResults(matches.map(entry => entry.note)); setLocal(true); setIdx(0);
      } catch {
        if (!cancelled) { index.current = null; setResults([]); setSearchError(true); }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, navigator.onLine ? 200 : 80);
    return () => { cancelled = true; controller.abort(); clearTimeout(t); };
  }, [q, open, retry, user]);

  if (!open) return null;
  const actions: Item[] = [
    { kind: 'action', id: 'new', title: 'Tạo ghi chú mới', hint: '', run: () => { onCreateNote(); onClose(); } },
    { kind: 'action', id: 'capture', title: 'Ghi chú nhanh', hint: 'Ctrl+Shift+N', run: () => { onQuickCapture(); onClose(); } },
    { kind: 'action', id: 'tasks', title: 'Mở Task Center', hint: '', run: () => { onOpenTasks(); onClose(); } },
    { kind: 'action', id: 'all', title: 'Đi tới: Tất cả ghi chú', hint: '', run: () => { onGoFilter(''); onClose(); } },
    { kind: 'action', id: 'recent', title: 'Đi tới: Gần đây', hint: '', run: () => { onGoFilter('recent'); onClose(); } },
    { kind: 'action', id: 'fav', title: 'Đi tới: Yêu thích', hint: '', run: () => { onGoFilter('favorites'); onClose(); } },
    { kind: 'action', id: 'pinned', title: 'Đi tới: Đã ghim', hint: '', run: () => { onGoFilter('pinned'); onClose(); } },
    { kind: 'action', id: 'trash', title: 'Đi tới: Thùng rác', hint: '', run: () => { onGoFilter('trash'); onClose(); } },
    ...themes.map(theme => ({ kind: 'action' as const, id: `theme-${theme.id}`, title: `Giao diện: ${theme.name}`, hint: '', run: () => { onSetTheme(theme.id); onClose(); } })),
    { kind: 'action', id: 'security', title: 'Mở Bảo mật & 2FA', hint: '', run: () => { onOpenSecurity(); onClose(); } },
  ];
  const nbItems: Item[] = notebooks.map(nb => ({
    kind: 'notebook', id: 'nb-' + nb.id, title: `Notebook: ${nb.title}`, hint: '',
    run: () => { onGoNotebook(nb.id); onClose(); },
  }));
  const noteItems: Item[] = results.map(n => ({
    kind: 'note', id: 'note-' + n.id, title: n.title, hint: plainPreview(n.search_snippet || n.content, 90),
    run: () => { onSelectNote(n, q.trim()); onClose(); },
  }));
  const all: Item[] = q.trim()
    ? [...noteItems, ...actions.filter(a => a.title.toLowerCase().includes(q.toLowerCase())), ...nbItems.filter(a => a.title.toLowerCase().includes(q.toLowerCase()))]
    : [...actions, ...nbItems];
  const safeIdx = Math.max(0, Math.min(idx, Math.max(0, all.length - 1)));
  const iconFor = (it: Item) => {
    if (it.kind === 'note') return <FileText size={16} className="text-muted shrink-0" />;
    if (it.kind === 'notebook') return <Folder size={16} className="text-muted shrink-0" />;
    if (it.id === 'new') return <Plus size={16} className="text-muted shrink-0" />;
    if (it.id === 'fav') return <Star size={16} className="text-muted shrink-0" />;
    if (it.id === 'pinned') return <Pin size={16} className="text-muted shrink-0" />;
    if (it.id === 'trash') return <Trash2 size={16} className="text-muted shrink-0" />;
    if (it.id === 'recent') return <Clock size={16} className="text-muted shrink-0" />;
    if (it.id === 'capture') return <PenLine size={16} className="text-muted shrink-0" />;
    if (it.id === 'tasks') return <ListChecks size={16} className="text-muted shrink-0" />;
    if (it.id.startsWith('theme-')) return it.id === 'theme-light' ? <Sun size={16} className="text-muted shrink-0" /> : it.id === 'theme-dark' ? <Moon size={16} className="text-muted shrink-0" /> : it.id === 'theme-system' ? <Monitor size={16} className="text-muted shrink-0" /> : <Palette size={16} className="text-muted shrink-0" />;
    if (it.id === 'security') return <Shield size={16} className="text-muted shrink-0" />;
    return <Search size={16} className="text-muted shrink-0" />;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/45 anim-fade-in" onClick={onClose} role="dialog" aria-modal="true" aria-label="Command Palette" ref={dialogRef} tabIndex={-1}>
      <div className="w-full max-w-xl bg-surface rounded-2xl shadow-[var(--hn-shadow)] overflow-hidden anim-scale-in" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 border-b border-line">
          <Search size={18} className="text-muted shrink-0" />
          <input ref={inputRef} value={q} onChange={e => { setQ(e.target.value); setResults([]); setIdx(0); }} aria-label="Tìm kiếm ghi chú, notebook, lệnh" placeholder="Tìm ghi chú, notebook, lệnh…"
            className="flex-1 min-w-0 h-12 bg-transparent outline-none text-sm placeholder:text-faint"
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.max(0, Math.min(i + 1, all.length - 1))); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(i - 1, 0)); }
              if (e.key === 'Enter' && all[safeIdx]) { e.preventDefault(); all[safeIdx].run(); }
              if (e.key === 'Escape') e.preventDefault();
            }} />
          <button type="button" aria-label="Đóng" onClick={onClose} className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><X size={16} /></button>
        </div>
        <div ref={resultsRef} className="max-h-[55dvh] overflow-y-auto p-2" aria-live="polite">
          {local && <p role="status" className="px-3 py-2 text-xs text-accentink">Bản sao trên thiết bị · {results.length} kết quả</p>}
          {searchError && <div className="text-sm text-danger px-3 py-2 text-center" role="alert">Không tìm kiếm được. <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Thử lại</button></div>}
          {searching && <p className="text-xs text-muted px-3 py-2" role="status">Đang tìm kiếm…</p>}
          {!searchError && !searching && all.length === 0 ? (
            <p className="text-sm text-muted px-3 py-6 text-center">Không tìm thấy gì cho “{q}”.</p>
          ) : all.map((it, i) => (
            <div key={it.id}>
            {(i === 0 || all[i - 1].kind !== it.kind) && <p className="text-xs text-muted px-3 pt-3 pb-1 font-medium">{it.kind === 'note' ? 'Ghi chú' : it.kind === 'notebook' ? 'Notebook' : 'Lệnh'}</p>}
            <button type="button" data-active-result={i === safeIdx} onMouseEnter={() => setIdx(i)} onClick={() => it.run()}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[10px] text-left text-sm ${i === safeIdx ? 'bg-selected text-accentink' : 'hover:bg-hover'}`}>
              {iconFor(it)}
              <span className="flex-1 min-w-0">
                <span className="block truncate font-medium">{it.title}</span>
                {it.hint && <span className="block truncate text-xs text-muted">{it.hint}</span>}
              </span>
              {it.hint && it.kind === 'action' && <kbd className="text-[11px] px-1.5 py-0.5 rounded bg-hover text-muted shrink-0">{it.hint}</kbd>}
            </button>
            </div>
          ))}
        </div>
        <div className="px-4 py-2 border-t border-line text-[11px] text-faint">↑ ↓ di chuyển · Enter chọn · Esc đóng · Ctrl+K mở lại</div>
      </div>
    </div>
  );
}
