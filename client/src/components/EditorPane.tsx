import { useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense, type CSSProperties } from 'react';
import {
  Star, Pin, Trash2, RotateCcw, Paperclip, History, Download, Clock, Link2, PenLine,
  Maximize2, Minimize2, MoreHorizontal, Check, Loader2, AlertTriangle, ChevronLeft, WifiOff, Sparkles,
  ImagePlus, LayoutTemplate, ImageOff, Search, X, ListTree, ChevronUp, ChevronDown, Minus, Plus, Tag,
} from 'lucide-react';
import type { Note, Notebook, ViewMode, SaveState, Ancestor, NoteVersion } from '../lib/types';
import { fmtDateTime, countWords } from '../lib/types';
import Editor, { type EditorHandle } from './Editor';
import MarkdownToolbar, { applyToolbarAction } from './MarkdownToolbar';
import { IconButton, SegmentedControl, EmptyState } from './ui';
import IconPicker from './IconPicker';
import MenuPopover from './MenuPopover';
import { PageIcon } from './PageIcon';

import { isImageMime } from '../lib/types';
import { connectScrollSync, type ScrollPort } from '../lib/scrollSync';
import { lineAtOffset, lineStarts } from '../lib/markdownSource';
import { clampSplit, clampFont, readPreference, savePreference, headingsOf, headingAt, findLiteralMatches, cycleIndex } from '../lib/writingNavigation';
import { isDialogActive } from '../lib/dialogFocus';

const MarkdownPreview = lazy(() => import('./MarkdownPreview'));
const VersionDiffModal = lazy(() => import('./VersionDiffModal'));
const DraftRecoveryModal = lazy(() => import('./DraftRecoveryModal'));

export default function EditorPane({ note, draft, setDraft, setDirty, dirty, saveState, lastSaved, onSave, notebooks,
  onChangeNotebook, onToggleFav, onTogglePin, onTrash, onRestore, onRequestDelete, view, setView,
  focusMode, onToggleFocus, dark, versions, backlinks, attachments, metaLoading, metaError, onRetryMeta, showVersions, setShowVersions,
  onRestoreVersion, onUploadAttachment, onDeleteAttachment, onSelectNote, onBackToList, onCreateNote, online, localDraft, onRestoreLocalDraft, onDiscardLocalDraft, onCopyLocalDraft, onToggleTask, onOpenAI,
  ancestors, onChangeIcon, onSetCover, onClearCover, onSaveAsTemplate,
  searchRequest, onClearSearch, syncPending }: {
  note: Note | null; draft: { title: string; content: string; tags: string }; setDraft: (d: { title: string; content: string; tags: string }) => void;
  setDirty: (b: boolean) => void; dirty: boolean; saveState: SaveState; lastSaved: string | null; onSave: () => void; notebooks: Notebook[];
  onChangeNotebook: (id: number | null) => void; onToggleFav: () => void; onTogglePin: () => void;
  onTrash: () => void; onRestore: () => void; onRequestDelete: () => void; view: ViewMode; setView: (v: ViewMode) => void;
  focusMode: boolean; onToggleFocus: () => void; dark: boolean; versions: NoteVersion[]; backlinks: any[]; attachments: any[];
  metaLoading: boolean; metaError: string; onRetryMeta: () => void;
  showVersions: boolean; setShowVersions: (b: boolean) => void; onRestoreVersion: (vid: number) => Promise<boolean>;
  onUploadAttachment: (f: File) => Promise<any>; onDeleteAttachment: (id: number) => void; onSelectNote: (n: any) => void;
  onBackToList: () => void; onCreateNote: () => void; online: boolean;
  localDraft: { title: string; content: string; tags: string; savedAt: number } | null;
  onRestoreLocalDraft: () => boolean; onDiscardLocalDraft: () => boolean; onCopyLocalDraft: () => Promise<boolean>; onToggleTask: (line: number, snapshot: string) => boolean; onOpenAI: () => void;
  ancestors: Ancestor[]; onChangeIcon: (icon: string | null) => void;
  onSetCover: (f: File) => void; onClearCover: () => void; onSaveAsTemplate: () => void;
  searchRequest: { query: string; nonce: number } | null; onClearSearch: () => void;
  syncPending: boolean;
}) {
  const editorRef = useRef<EditorHandle | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [editorPort, setEditorPort] = useState<ScrollPort | null>(null);
  const [previewPort, setPreviewPort] = useState<ScrollPort | null>(null);
  const [scrollSync, setScrollSync] = useState(() => { try { return localStorage.getItem('hn-scroll-sync') !== 'off'; } catch { return true; } });
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [splitRatio, setSplitRatio] = useState(() => readPreference('hn-split-ratio', 50, clampSplit));
  const defaultFont = matchMedia('(pointer: coarse)').matches ? 16 : 14;
  const [fontSize, setFontSize] = useState(() => readPreference('hn-writing-font', defaultFont, clampFont));
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [fontToolsOpen, setFontToolsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const headings = useMemo(() => outlineOpen ? headingsOf(draft.content) : [], [draft.content, outlineOpen]);
  const matches = useMemo(() => findOpen ? findLiteralMatches(draft.content, findQuery) : [], [draft.content, findOpen, findQuery]);
  const safeFindIndex = matches.length ? Math.min(findIndex, matches.length - 1) : 0;
  const lineOffsets = useMemo(() => lineStarts(draft.content), [draft.content]);
  useEffect(() => savePreference('hn-split-ratio', splitRatio), [splitRatio]);
  useEffect(() => savePreference('hn-writing-font', fontSize), [fontSize]);
  useEffect(() => { if (findOpen) findInput.current?.focus(); }, [findOpen]);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const iconAnchorRef = useRef<HTMLDivElement>(null);
  const [diffVersion, setDiffVersion] = useState<NoteVersion | null>(null);
  const [canSplit, setCanSplit] = useState(false);
  useLayoutEffect(() => {
    if (!paneRef.current) return;
    const update = (width: number) => setCanSplit(width >= 780);
    update(paneRef.current.clientWidth);
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width));
    observer.observe(paneRef.current);
    return () => observer.disconnect();
  }, [note?.id]);
  useEffect(() => {
    setDiffVersion(null); setMenuOpen(false); setIconPickerOpen(false); setRecoveryOpen(false);
  }, [note?.id]);
  useEffect(() => {
    if (!note || view !== 'split' || !canSplit || !scrollSync || !editorPort || !previewPort) return;
    return connectScrollSync(editorPort, previewPort);
  }, [note?.id, view, canSplit, scrollSync, editorPort, previewPort]);
  const split = view === 'split' && canSplit;
  const showEditor = view !== 'preview';
  const showPreview = view === 'preview' || split;
  const jumpToLine = (line: number) => {
    if (showEditor) editorPort?.write({ line });
    if (showPreview) previewPort?.write({ line });
    setActiveHeading(headingAt(headings, line));
  };
  useEffect(() => {
    if (!outlineOpen || !headings.length) return;
    const ports = [showEditor ? editorPort : null, showPreview ? previewPort : null].filter((p): p is ScrollPort => !!p);
    let frame = 0;
    let driver = ports[0];
    const update = () => {
      if (frame || !driver) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (driver) {
          const loc = driver.read();
          setActiveHeading(headingAt(headings, loc.edge === 'bottom' ? Infinity : loc.line + 0.25));
        }
      });
    };
    const clean = ports.map(port => {
      const intent = () => { driver = port; };
      const scroll = () => { if (port === driver) update(); };
      const events = ['wheel','touchstart','pointerdown','keydown'];
      events.forEach(event => port.element.addEventListener(event, intent, { passive: true }));
      port.element.addEventListener('scroll', scroll, { passive: true });
      return () => { events.forEach(event => port.element.removeEventListener(event, intent)); port.element.removeEventListener('scroll', scroll); };
    });
    update();
    return () => { cancelAnimationFrame(frame); clean.forEach(fn => fn()); };
  }, [outlineOpen, headings, showEditor, showPreview, editorPort, previewPort]);
  useEffect(() => {
    if (!findOpen || !matches[safeFindIndex]) return;
    // A source match is authoritative even when Markdown syntax is hidden in Preview.
    const line = lineAtOffset(lineOffsets, matches[safeFindIndex].from);
    const frame = requestAnimationFrame(() => {
      if (showEditor) editorPort?.write({ line });
      if (showPreview) previewPort?.write({ line });
    });
    return () => cancelAnimationFrame(frame);
  }, [findOpen, matches, safeFindIndex, lineOffsets, showEditor, showPreview, editorPort, previewPort]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (!note || !paneRef.current?.getClientRects().length || event.defaultPrevented || isDialogActive() ||
          (document.activeElement !== document.body && !paneRef.current?.contains(document.activeElement))) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault(); event.stopPropagation(); setFindOpen(true); findInput.current?.focus();
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [note?.id]);
  // Ctrl+B / Ctrl+I inside the editor pane.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!note || localDraft || !editorRef.current?.hasFocus() || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); applyToolbarAction(editorRef.current, 'bold'); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); applyToolbarAction(editorRef.current, 'italic'); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [note, localDraft]);

  if (!note) {
    return (
      <main className="hn-editor-blank flex-1 flex items-center justify-center overflow-auto bg-bg px-6 py-12">
        <div className="max-w-[520px] w-full anim-fade-in">
          <div className="w-14 h-14 rounded-2xl bg-accent text-white flex items-center justify-center shadow-[var(--hn-shadow)] mb-9"><PenLine size={25} strokeWidth={1.7} /></div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-accentink mb-4">Một góc dành cho ý tưởng</p>
          <h2 className="font-display text-5xl sm:text-6xl font-medium leading-[1.05] tracking-tight text-ink">Mọi điều hay đều bắt đầu từ một dòng chữ.</h2>
          <p className="text-muted text-sm sm:text-base leading-relaxed mt-5 max-w-[390px]">Chọn một trang bên trái để tiếp tục, hoặc mở trang mới và bắt đầu viết theo cách của bạn.</p>
          <button type="button" onClick={onCreateNote} className="mt-8 min-h-[44px] px-5 rounded-xl bg-accent text-white text-sm font-semibold hover:brightness-110 inline-flex items-center gap-2"><PenLine size={16} /> Bắt đầu viết</button>
          <p className="mt-10 text-xs text-muted">Mẹo: nhấn <kbd className="px-1.5 py-0.5 rounded border border-line bg-surface">Ctrl K</kbd> để tìm nhanh ghi chú.</p>
        </div>
      </main>
    );
  }

  const nbName = notebooks.find(n => n.id === note.notebook_id)?.title ?? 'Không notebook';
  const counts = countWords(draft.content);
  const cover = note.cover_attachment_id ? attachments.find((a: any) => a.id === note.cover_attachment_id && isImageMime(a.mime)) : null;
  const parents = ancestors.filter(a => a.id !== note.id);
  // A legacy desktop 'split' preference falls back to edit on mobile.

  const savePill = localDraft ?
    <button type="button" onClick={() => setRecoveryOpen(true)} className="inline-flex items-center gap-1.5 text-xs text-warning font-medium"><AlertTriangle size={13} /> Có bản nháp cần xử lý</button>
    : saveState === 'error'
    ? <button type="button" onClick={onSave} className="inline-flex items-center gap-1.5 text-xs text-danger font-medium"><AlertTriangle size={13} /> Chưa lưu an toàn — Thử lại</button>
    : saveState === 'backup'
      ? <button type="button" onClick={onSave} className="inline-flex items-center gap-1.5 text-xs text-warning font-medium"><WifiOff size={13} /> Chỉ có bản sao dự phòng · Thử đồng bộ lại</button>
      : saveState === 'saving'
        ? <span className="inline-flex items-center gap-1.5 text-xs text-muted"><Loader2 size={13} className="animate-spin" /> Đang lưu…</span>
        : dirty
          ? <span className="inline-flex items-center gap-1.5 text-xs text-warning font-medium"><AlertTriangle size={13} /> Có thay đổi chưa lưu</span>
        : syncPending || saveState === 'local'
          ? <span className="inline-flex items-center gap-1.5 text-xs text-warning font-medium"><WifiOff size={13} /> Đã lưu trên thiết bị · chờ đồng bộ</span>
          : saveState === 'saved'
            ? <span className="inline-flex items-center gap-1.5 text-xs text-success"><Check size={13} /> Đã lưu lên máy chủ{lastSaved ? ' · ' + lastSaved : ''}</span>
            : !online
              ? <span className="inline-flex items-center gap-1.5 text-xs text-warning font-medium"><WifiOff size={13} /> Ngoại tuyến · bản đã mở</span>
              : <span className="text-xs text-muted">Không có thay đổi</span>;

  const handleFiles = async (files: FileList | File[]) => {
    if (localDraft) return;
    for (const f of Array.from(files)) {
      if (!mounted.current) return;
      const att = await onUploadAttachment(f);
      if (!mounted.current) return;
      if (!att) break;
      // Images embed as Markdown images; every other file becomes a plain
      // link so the preview can render an attachment card (never a broken <img>).
      const syntax = isImageMime(att.mime) || isImageMime(f.type)
        ? `\n![${att.original_name}](/api/attachments/${att.id}/download)\n`
        : `\n[${att.original_name}](/api/attachments/${att.id}/download)\n`;
      editorRef.current?.insertAtCursor(syntax);
    }
  };
  const onPaste = (e: React.ClipboardEvent) => { const files = e.clipboardData?.files; if (files && files.length > 0) { e.preventDefault(); void handleFiles(files); } };
  const onDrop = (e: React.DragEvent) => { e.preventDefault(); if (e.dataTransfer.files.length > 0) void handleFiles(e.dataTransfer.files); };

  return (
    <main ref={paneRef} tabIndex={-1} className="hn-editor-pane flex-1 flex flex-col overflow-hidden bg-bg min-w-0 outline-none" aria-label="Ghi chú đang mở" style={{ '--hn-writing-font': fontSize + 'px' } as CSSProperties}>
      {/* Cover image */}
      {cover && (
        <div className="hn-editor-cover relative shrink-0 group">
          <img src={`/api/attachments/${cover.id}/download`} alt="Ảnh bìa" className="w-full h-[clamp(4rem,14dvh,10rem)] object-cover" />
          <div className="absolute right-3 top-3 hidden group-hover:flex gap-1.5">
            <button type="button" onClick={() => coverRef.current?.click()} className="min-h-[32px] px-3 rounded-lg bg-black/60 text-white text-xs font-medium">Đổi ảnh bìa</button>
            <button type="button" onClick={onClearCover} className="min-h-[32px] px-3 rounded-lg bg-black/60 text-white text-xs font-medium inline-flex items-center gap-1"><ImageOff size={13} /> Xóa ảnh bìa</button>
          </div>
        </div>
      )}
      <input ref={coverRef} type="file" className="hidden" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (f) onSetCover(f); e.target.value = ''; }} />
      {/* Header */}
      <div className="hn-editor-header px-3 sm:px-6 pt-2 pb-2 border-b border-line bg-surface shrink-0">
        <div className="flex items-center gap-2 text-xs text-muted min-h-[30px]">
          {!focusMode && <button type="button" className="lg:hidden inline-flex items-center gap-1 min-h-[44px] px-1.5 rounded-xl text-accentink font-semibold hover:bg-hover whitespace-nowrap shrink-0" onClick={onBackToList}><ChevronLeft size={17} /> Danh sách</button>}
          <span className="hn-editor-breadcrumb truncate">
            {nbName}
            {parents.map(p => (
              <span key={p.id}>
                <span className="text-faint"> / </span>
                <button type="button" className="hover:text-ink hover:underline" onClick={() => onSelectNote({ id: p.id, title: p.title })}>{p.title}</button>
              </span>
            ))}
            <span className="text-faint"> / </span> {note.title}
          </span>
          <span className="ml-auto min-w-0 text-right" aria-live="polite">{savePill}</span>
        </div>
        <div className="flex items-center gap-1.5 mt-1">
          <div className="relative shrink-0" ref={iconAnchorRef}>
            <button type="button" title="Đổi biểu tượng trang" aria-label="Đổi biểu tượng trang" aria-haspopup="menu" aria-expanded={iconPickerOpen}
              onClick={() => setIconPickerOpen(o => !o)}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover">
              <PageIcon icon={note.icon} size={22} />
            </button>
            <MenuPopover open={iconPickerOpen} anchorEl={iconAnchorRef.current} onClose={() => setIconPickerOpen(false)} align="left" width={300} label="Biểu tượng trang">
              <IconPicker value={note.icon} onChange={icon => { onChangeIcon(icon); }} onClose={() => setIconPickerOpen(false)} />
            </MenuPopover>
          </div>
          <input value={draft.title} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }}
            className="flex-1 min-w-0 bg-transparent outline-none font-display font-semibold tracking-tight text-2xl sm:text-[34px] leading-tight placeholder:text-faint" placeholder="Tiêu đề ghi chú…" aria-label="Tiêu đề ghi chú" />
          <IconButton className="max-sm:hidden" title={note.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'} onClick={onToggleFav} active={note.is_favorite}><Star size={17} className={note.is_favorite ? 'fill-amber-500 text-amber-500' : ''} /></IconButton>
          <IconButton className="max-sm:hidden" title={note.is_pinned ? 'Bỏ ghim' : 'Ghim'} onClick={onTogglePin} active={note.is_pinned}><Pin size={17} className={note.is_pinned ? 'text-accent' : ''} /></IconButton>
          <IconButton className="max-sm:hidden" title="AI Assistant" onClick={onOpenAI}><Sparkles size={17} /></IconButton>
          <IconButton className="max-sm:hidden" title={focusMode ? 'Thoát Focus Mode (Esc)' : 'Focus Mode'} onClick={onToggleFocus} active={focusMode}>{focusMode ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</IconButton>
          <div className="relative" ref={menuAnchorRef}>
            <IconButton title="Menu thao tác" onClick={() => setMenuOpen(o => !o)}><MoreHorizontal size={17} /></IconButton>
            <MenuPopover open={menuOpen} anchorEl={menuAnchorRef.current} onClose={() => setMenuOpen(false)} align="right" width={208} label="Menu thao tác">
              <button type="button" role="menuitem" className="sm:hidden w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onToggleFav(); }}><Star size={14} /> {note.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'}</button>
              <button type="button" role="menuitem" className="sm:hidden w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onTogglePin(); }}><Pin size={14} /> {note.is_pinned ? 'Bỏ ghim' : 'Ghim'}</button>
              <button type="button" role="menuitem" className="sm:hidden w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onOpenAI(); }}><Sparkles size={14} /> AI Assistant</button>
              <button type="button" role="menuitem" className="sm:hidden w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onToggleFocus(); }}>{focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />} {focusMode ? 'Thoát Focus Mode' : 'Focus Mode'}</button>
              <div className="sm:hidden my-1 border-t border-line" />
              {note.deleted_at ? (
                <>
                  <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onRestore(); }}><RotateCcw size={14} /> Khôi phục khỏi thùng rác</button>
                  <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-danger hover:bg-dangersoft" onClick={() => { setMenuOpen(false); onRequestDelete(); }}><Trash2 size={14} /> Xóa vĩnh viễn</button>
                </>
              ) : (
                <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onTrash(); }}><Trash2 size={14} /> Chuyển vào thùng rác</button>
              )}
              <a href={`/api/notes/${note.id}/export`} role="menuitem" className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => setMenuOpen(false)}><Download size={14} /> Export .md</a>
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); coverRef.current?.click(); }}><ImagePlus size={14} /> {cover ? 'Đổi ảnh bìa' : 'Thêm ảnh bìa'}</button>
              {cover && <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onClearCover(); }}><ImageOff size={14} /> Xóa ảnh bìa</button>}
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); setMetadataOpen(v => !v); }}><Tag size={14} /> {metadataOpen ? 'Ẩn sổ và thẻ' : 'Sổ và thẻ'}</button>
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onSaveAsTemplate(); }}><LayoutTemplate size={14} /> Lưu làm mẫu</button>
            </MenuPopover>
          </div>
        </div>
        {metadataOpen && <div className="flex gap-2 mt-2 flex-wrap min-w-0">
          <select value={note.notebook_id ?? ''} onChange={e => onChangeNotebook(e.target.value ? Number(e.target.value) : null)} aria-label="Chọn notebook"
            className="min-h-[36px] rounded-[10px] border border-line bg-surface px-2.5 text-sm focus:border-accent focus:outline-none max-w-[180px]">
            <option value="">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}
          </select>
          <input value={draft.tags} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, tags: e.target.value }); setDirty(true); }} placeholder="Tags, cách nhau bằng dấu phẩy"
            className="flex-1 min-w-[140px] min-h-[36px] rounded-[10px] border border-line bg-surface px-2.5 text-sm placeholder:text-faint focus:border-accent focus:outline-none" aria-label="Tags" />
          </div>}
        <div className="hn-editor-actions flex items-center gap-1 mt-1.5 flex-wrap">
          <SegmentedControl value={!canSplit && view === 'split' ? 'edit' : view}
            onChange={setView} ariaLabel="Chế độ xem" touch
            options={canSplit
              ? [{ value: 'edit' as const, label: 'Soạn thảo' }, { value: 'preview' as const, label: 'Xem trước' }, { value: 'split' as const, label: 'Chia đôi' }]
              : [{ value: 'edit' as const, label: 'Soạn thảo' }, { value: 'preview' as const, label: 'Xem trước' }]} />
          <button type="button" title="Mục lục" aria-label="Mục lục" aria-expanded={outlineOpen} onClick={() => setOutlineOpen(v => !v)} className="hn-editor-touch rounded-lg grid place-items-center hover:bg-hover"><ListTree size={18}/></button>
          <button type="button" title="Tìm trong ghi chú (Ctrl+F)" aria-label="Tìm trong ghi chú" aria-expanded={findOpen} onClick={() => setFindOpen(v => !v)} className="hn-editor-touch rounded-lg grid place-items-center hover:bg-hover"><Search size={18}/></button>
          <button type="button" title="Cỡ chữ" aria-label="Cỡ chữ" aria-expanded={fontToolsOpen} onClick={() => setFontToolsOpen(v => !v)} className="hn-font-toggle hn-editor-touch rounded-lg text-sm font-semibold place-items-center hover:bg-hover">Aa</button>
          <div className={`hn-font-tools ${fontToolsOpen ? 'is-open' : ''} items-center gap-1 rounded-lg bg-hover`} role="group" aria-label="Điều chỉnh cỡ chữ">
            <button type="button" title="Giảm cỡ chữ" aria-label="Giảm cỡ chữ" disabled={fontSize <= 12} onClick={() => setFontSize(v => clampFont(v - 1))} className="min-h-[36px] min-w-[32px] grid place-items-center disabled:opacity-40"><Minus size={15}/></button>
            <button type="button" title="Đặt lại cỡ chữ" aria-label="Đặt lại cỡ chữ" onClick={() => setFontSize(defaultFont)} className="min-h-[36px] text-xs tabular-nums">{fontSize}px</button>
            <button type="button" title="Tăng cỡ chữ" aria-label="Tăng cỡ chữ" disabled={fontSize >= 24} onClick={() => setFontSize(v => clampFont(v + 1))} className="min-h-[36px] min-w-[32px] grid place-items-center disabled:opacity-40"><Plus size={15}/></button>
          </div>
          {split && <button type="button" aria-pressed={scrollSync}
            title={scrollSync ? 'Tắt đồng bộ cuộn' : 'Bật đồng bộ cuộn'}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-xs ${scrollSync ? 'bg-selected text-accentink' : 'text-muted hover:bg-hover'}`}
            onClick={() => { const next = !scrollSync; setScrollSync(next); try { localStorage.setItem('hn-scroll-sync', next ? 'on' : 'off'); } catch {} }}>
            <Link2 size={15} /> Đồng bộ cuộn
          </button>}
        </div>
      </div>

      {findOpen && <div className="shrink-0 flex flex-wrap items-center gap-1 px-3 py-2 border-b border-line bg-surface" role="search" aria-label="Tìm trong ghi chú">
        <input ref={findInput} aria-label="Nội dung cần tìm" placeholder="Tìm trong ghi chú…" value={findQuery} onChange={e => { setFindQuery(e.target.value); setFindIndex(0); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setFindIndex(cycleIndex(safeFindIndex, e.shiftKey ? -1 : 1, matches.length)); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFindOpen(false); } }}
          className="flex-1 min-w-[110px] rounded-lg border border-line bg-bg px-2 min-h-[36px] text-sm"/>
        <span role="status" className="text-xs tabular-nums text-muted">{matches.length ? safeFindIndex+1 : 0}/{matches.length}{matches.length === 5000 ? '+' : ''}</span>
        <button type="button" aria-label="Kết quả trước" disabled={!matches.length} onClick={() => setFindIndex(cycleIndex(safeFindIndex,-1,matches.length))} className="min-w-[36px] min-h-[36px] grid place-items-center disabled:opacity-40"><ChevronUp size={16}/></button>
        <button type="button" aria-label="Kết quả tiếp theo" disabled={!matches.length} onClick={() => setFindIndex(cycleIndex(safeFindIndex,1,matches.length))} className="min-w-[36px] min-h-[36px] grid place-items-center disabled:opacity-40"><ChevronDown size={16}/></button>
        <button type="button" aria-label="Đóng tìm trong ghi chú" onClick={() => setFindOpen(false)} className="min-w-[36px] min-h-[36px] grid place-items-center"><X size={16}/></button>
      </div>}
      {outlineOpen && <nav aria-label="Mục lục ghi chú" className="shrink-0 max-h-[24dvh] overflow-y-auto bg-surface border-b border-line p-2">
        {headings.length ? headings.map(h => <button key={h.line} type="button" aria-current={activeHeading === h.line ? 'location' : undefined} onClick={() => jumpToLine(h.line)}
          style={{ paddingLeft: 8 + (h.depth - 1) * 12 }} className={`block w-full text-left min-h-[32px] text-sm truncate rounded-lg hover:bg-hover ${activeHeading === h.line ? 'bg-selected text-accentink font-medium' : 'text-muted'}`}>{h.title}</button>) :
          <p className="text-xs text-muted p-2">Thêm tiêu đề Markdown để tạo mục lục.</p>}
      </nav>}
      {/* One Markdown toolbar for the active CodeMirror editor. */}
      {showEditor && !localDraft && <MarkdownToolbar editorRef={editorRef} onPickImage={() => fileRef.current?.click()} />}
      <input ref={fileRef} type="file" className="hidden" accept="image/*,.pdf,.txt,.md" onChange={async e => { const f = e.target.files?.[0]; if (f) await handleFiles([f]); e.target.value = ''; }} />

      {/* Local draft restore (offline/interrupted-edit safety net) */}
      {localDraft && (
        <div className="shrink-0 flex items-center gap-2 flex-wrap px-3 sm:px-5 py-2 bg-warningsoft text-sm border-b border-line">
          <AlertTriangle size={15} className="text-warning shrink-0" />
          <span className="flex-1 min-w-[150px]">Có bản nháp lưu lúc {new Date(localDraft.savedAt).toLocaleTimeString('vi-VN')}. Tạm khóa chỉnh sửa ghi chú này để không ghi đè nháp.</span>
          <button type="button" onClick={() => setRecoveryOpen(true)} className="min-h-[36px] px-3 rounded-lg bg-accent text-white text-xs font-medium">So sánh và xử lý</button>
        </div>
      )}

      {searchRequest && (
        <div className="shrink-0 flex items-center gap-2 border-b border-line bg-accentsoft/55 px-3 sm:px-5 py-2 text-xs">
          <Search size={14} className="text-accentink shrink-0" />
          <span className="text-muted">Đang hiển thị kết quả cho</span>
          <strong className="truncate">“{searchRequest.query}”</strong>
          <button type="button" onClick={onClearSearch} aria-label="Xóa đánh dấu tìm kiếm"
            className="ml-auto min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Body */}
      <div className={`flex-1 flex overflow-hidden ${focusMode ? 'justify-center' : ''}`} onPaste={onPaste} onDrop={onDrop} onDragOver={e => e.preventDefault()}>
        <div ref={splitRef} className={`flex-1 flex flex-col md:flex-row overflow-hidden ${focusMode && view !== 'split' ? 'max-w-[860px] w-full mx-auto border-x border-line' : ''}`}>
          <div style={split ? { flex: '0 0 ' + splitRatio + '%' } : undefined} className={`${!showEditor ? 'hidden' : split ? 'flex' : 'flex flex-1'} h-full min-w-0 flex-col overflow-hidden`}>
            <Editor ref={editorRef} findRequest={findOpen ? { query: findQuery, index: safeFindIndex } : null} readOnly={!!localDraft} visible={showEditor} onScrollPort={setEditorPort} value={draft.content} dark={dark} searchRequest={searchRequest}
              onChange={v => { setDraft({ ...draft, content: v }); setDirty(true); }} />
          </div>
          {split && <div role="separator" aria-label="Tỷ lệ chia đôi" aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(splitRatio)} tabIndex={0}
            className="relative shrink-0 w-2 cursor-col-resize touch-none bg-line hover:bg-accent focus-visible:bg-accent outline-none"
            onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; const bounds = splitRef.current?.getBoundingClientRect(); if (bounds?.width) setSplitRatio(clampSplit((e.clientX-bounds.left)/bounds.width*100)); }}
            onDoubleClick={() => setSplitRatio(50)}
            onKeyDown={e => { if (['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) { e.preventDefault(); setSplitRatio(v => clampSplit(e.key === 'Home' ? 25 : e.key === 'End' ? 75 : v + (e.key === 'ArrowLeft' ? -5 : 5))); } }} />}
          {showPreview && (
            <div className="flex-1 h-full min-w-0 flex flex-col overflow-hidden">
              <Suspense fallback={<div className="flex-1 flex items-center justify-center text-sm text-muted">Đang dựng bản xem trước…</div>}>
                <MarkdownPreview markdown={draft.content} onScrollPort={setPreviewPort} dark={dark} attachments={attachments} searchRequest={findOpen && findQuery ? { query: findQuery, nonce: 0, literal: true, noAutoScroll: true } : searchRequest}
                  onToggleTask={localDraft ? undefined : onToggleTask} />
              </Suspense>
              {backlinks.length > 0 && (
                <div className="border-t border-line bg-surface px-5 py-3 shrink-0">
                  <h3 className="font-semibold text-sm flex gap-1.5 items-center"><Link2 size={15} /> Backlinks</h3>
                  {backlinks.map((b: any) => <button key={b.id} type="button" className="block text-accentink underline text-sm mt-1" onClick={() => onSelectNote(b)}>{b.title}</button>)}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {(metaLoading || metaError) && <div role={metaError ? 'alert' : 'status'} className="shrink-0 px-3 py-1.5 border-t border-line text-xs text-muted">
        {metaError || 'Đang tải lịch sử, liên kết và tệp đính kèm…'}
        {metaError && <button type="button" className="ml-2 underline min-h-[28px]" onClick={onRetryMeta}>Thử lại</button>}
      </div>}
      {/* Footer */}
      <div className="hn-editor-footer border-t border-line bg-surface px-3 sm:px-6 hn-safe-bottom flex items-center gap-x-3 flex-wrap text-xs text-muted shrink-0">
        <span>{counts.words} từ · {counts.chars} ký tự</span>
        <button type="button" onClick={() => { if (detailsOpen) setShowVersions(false); setDetailsOpen(!detailsOpen); }} aria-expanded={detailsOpen} className="hn-details-toggle ml-auto items-center min-h-[44px] px-2 text-accentink font-semibold">Tệp &amp; lịch sử <ChevronDown size={14} className={detailsOpen ? 'rotate-180' : ''} /></button>
        <div className={`hn-details-tools ${detailsOpen ? 'is-open' : ''} min-w-0 items-center gap-x-3 flex-wrap`}>
        <span className="inline-flex items-center gap-1"><Clock size={12} /> Tạo {fmtDateTime(note.created_at)}</span>
        <label className="inline-flex items-center gap-1 cursor-pointer text-accentink font-medium min-h-[44px] rounded-lg focus-within:outline-2 focus-within:outline-accent"><Paperclip size={13} /> Đính kèm ({attachments.length})<input data-testid="note-attachment-upload" aria-label="Tải tệp đính kèm" type="file" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; if (f) await handleFiles([f]); e.target.value = ''; }} /></label>
        {attachments.map((a: any) => (
          <span key={a.id} className="inline-flex items-center gap-1 bg-hover rounded-full px-2 py-1 text-xs">
            <a href={`/api/attachments/${a.id}/download`} className="underline truncate max-w-[140px]">{a.original_name}</a>
            <button type="button" aria-label={`Xóa đính kèm ${a.original_name}`} onClick={() => onDeleteAttachment(a.id)} className="min-w-[44px] min-h-[44px]">×</button>
          </span>
        ))}
        <button type="button" onClick={() => setShowVersions(!showVersions)} className="inline-flex items-center gap-1 min-h-[44px]"><History size={13} /> Lịch sử ({versions.length})</button>
        <a href={`/api/notes/${note.id}/export`} className="inline-flex items-center gap-1 text-accentink min-h-[44px]"><Download size={13} /> Xuất .md</a>
        </div>
      </div>
      {showVersions && (
        <div className="max-h-48 overflow-auto border-t border-line bg-sidebar p-3 text-sm shrink-0">
          <p className="font-semibold mb-1">Version history — snapshot lưu khi nội dung/tiêu đề thay đổi:</p>
          {!metaLoading && !metaError && versions.length === 0 && <p className="text-muted">Chưa có phiên bản cũ.</p>}
          {versions.map((v) => (
            <div key={v.id} className="flex justify-between gap-2 py-1.5 border-b border-line">
              <span className="truncate">{v.title} — {fmtDateTime(v.created_at)}</span>
              <span className="flex gap-3 shrink-0"><button type="button" className="text-accentink font-medium" onClick={() => setDiffVersion(v)}>So sánh</button><button type="button" className="text-accentink font-medium" onClick={() => { void onRestoreVersion(v.id); }}>Khôi phục</button></span>
            </div>
          ))}
        </div>
      )}
      {recoveryOpen && localDraft && <Suspense fallback={null}><DraftRecoveryModal
        key={note.id + ':' + localDraft.savedAt} backup={localDraft}
        original={{ title: note.title, content: note.content, tags: note.tags.join(', '), savedAt: fmtDateTime(note.updated_at) }}
        originalLabel="Bản ghi chú đã mở (lần tải gần nhất)"
        online={online} onClose={() => setRecoveryOpen(false)} onRestore={onRestoreLocalDraft} onDiscard={onDiscardLocalDraft} onCopy={onCopyLocalDraft} /></Suspense>}
      <Suspense fallback={null}><VersionDiffModal version={diffVersion} currentTitle={draft.title} currentContent={draft.content} onClose={() => setDiffVersion(null)} onRestore={async id => {
        const success = await onRestoreVersion(id);
        if (success) setDiffVersion(null);
        return success;
      }} /></Suspense>
    </main>
  );
}
