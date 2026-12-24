import { useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense, type CSSProperties } from 'react';
import {
  Star, Pin, Trash2, RotateCcw, Paperclip, Download, Link2, Maximize2, Minimize2, MoreHorizontal, AlertTriangle, ChevronLeft, Sparkles,
  ImagePlus, LayoutTemplate, ImageOff, Search, X, PanelRight, ChevronUp, ChevronDown, Minus, Plus, Smile, FilePlus2, FolderInput,
} from 'lucide-react';
import type { Note, Notebook, ViewMode, SaveState, Ancestor, NoteVersion } from '../lib/types';
import { fmtDateTime, countWords } from '../lib/types';
import Editor, { type EditorHandle } from './Editor';
import MarkdownToolbar, { applyToolbarAction } from './MarkdownToolbar';
import { SegmentedControl } from './ui';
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
  focusMode, onToggleFocus, dark, versions, backlinks, attachments, metaLoading, metaError, onRetryMeta,
  onRestoreVersion, onUploadAttachment, onDeleteAttachment, onSelectNote, onBackToList, onCreateNote, online, localDraft, onRestoreLocalDraft, onDiscardLocalDraft, onCopyLocalDraft, onToggleTask, onOpenAI,
  ancestors, onChangeIcon, onSetCover, onClearCover, onSaveAsTemplate, onCreateChild, onMove,
  searchRequest, onClearSearch, syncPending }: {
  note: Note | null; draft: { title: string; content: string; tags: string }; setDraft: (d: { title: string; content: string; tags: string }) => void;
  setDirty: (b: boolean) => void; dirty: boolean; saveState: SaveState; lastSaved: string | null; onSave: () => void; notebooks: Notebook[];
  onChangeNotebook: (id: number | null) => void; onToggleFav: () => void; onTogglePin: () => void;
  onTrash: () => void; onRestore: () => void; onRequestDelete: () => void; view: ViewMode; setView: (v: ViewMode) => void;
  focusMode: boolean; onToggleFocus: () => void; dark: boolean; versions: NoteVersion[]; backlinks: any[]; attachments: any[];
  metaLoading: boolean; metaError: string; onRetryMeta: () => void;
  onRestoreVersion: (vid: number) => Promise<boolean>;
  onUploadAttachment: (f: File) => Promise<any>; onDeleteAttachment: (id: number) => void; onSelectNote: (n: any) => void;
  onBackToList: () => void; onCreateNote: () => void; online: boolean;
  localDraft: { title: string; content: string; tags: string; savedAt: number } | null;
  onRestoreLocalDraft: () => boolean; onDiscardLocalDraft: () => boolean; onCopyLocalDraft: () => Promise<boolean>; onToggleTask: (line: number, snapshot: string) => boolean; onOpenAI: () => void;
  ancestors: Ancestor[]; onChangeIcon: (icon: string | null) => void;
  onSetCover: (f: File) => void; onClearCover: () => void; onSaveAsTemplate: () => void;
  onCreateChild: () => void; onMove: () => void;
  searchRequest: { query: string; nonce: number } | null; onClearSearch: () => void;
  syncPending: boolean;
}) {
  const editorRef = useRef<EditorHandle | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [editorPort, setEditorPort] = useState<ScrollPort | null>(null);
  const [previewPort, setPreviewPort] = useState<ScrollPort | null>(null);
  const [scrollSync, setScrollSync] = useState(() => { try { return localStorage.getItem('hn-scroll-sync') !== 'off'; } catch { return true; } });
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [splitRatio, setSplitRatio] = useState(() => readPreference('hn-split-ratio', 50, clampSplit));
  const defaultFont = matchMedia('(pointer: coarse)').matches ? 16 : 14;
  const [fontSize, setFontSize] = useState(() => readPreference('hn-writing-font', defaultFont, clampFont));
  // Wide screens remember the panel; on a phone it covers the note, so it starts closed.
  const [panelOpen, setPanelOpen] = useState(() => { try { return innerWidth >= 1024 && localStorage.getItem('hn-details') === 'on'; } catch { return false; } });
  const togglePanel = () => { const next = !panelOpen; setPanelOpen(next); try { localStorage.setItem('hn-details', next ? 'on' : 'off'); } catch {} };
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  // Parsing the outline and counting words of a long note waits for a pause in typing.
  const [settled, setSettled] = useState(draft.content);
  useEffect(() => { const timer = setTimeout(() => setSettled(draft.content), 300); return () => clearTimeout(timer); }, [draft.content]);
  const headings = useMemo(() => panelOpen ? headingsOf(settled) : [], [settled, panelOpen]);
  const counts = useMemo(() => panelOpen ? countWords(settled) : { words: 0, chars: 0 }, [settled, panelOpen]);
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
  const [narrow, setNarrow] = useState(true);
  useLayoutEffect(() => {
    if (!paneRef.current) return;
    const update = (width: number) => { setCanSplit(width >= 780); setNarrow(width < 640); };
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
  const jumpRef = useRef<(line: number) => void>(() => {});
  const jumpToLine = (line: number) => {
    if (showEditor) editorPort?.write({ line });
    if (showPreview) previewPort?.write({ line });
    setActiveHeading(headingAt(headings, line));
  };
  jumpRef.current = jumpToLine;
  useEffect(() => {
    if (!panelOpen || !headings.length) return;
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
  }, [panelOpen, headings, showEditor, showPreview, editorPort, previewPort]);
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

  const outline = useMemo(() => headings.map(h => <button key={h.line} type="button" aria-current={activeHeading === h.line ? 'location' : undefined} onClick={() => jumpRef.current(h.line)}
    style={{ paddingLeft: 8 + (h.depth - 1) * 12 }} className={`block w-full -ml-2 text-left min-h-[32px] truncate rounded-lg hover:bg-hover ${activeHeading === h.line ? 'text-accentink font-semibold' : 'text-muted'}`}>{h.title}</button>), [headings, activeHeading]);

  if (!note) {
    return (
      <main className="flex-1 flex items-center justify-center bg-bg px-6">
        <div className="text-center text-sm text-muted">
          <p>Chọn một ghi chú để đọc hoặc viết tiếp.</p>
          <button type="button" onClick={onCreateNote} className="mt-4 min-h-[40px] px-4 rounded-[10px] bg-accent text-white font-medium hover:brightness-110">Viết ghi chú mới</button>
        </div>
      </main>
    );
  }

  const nbName = notebooks.find(n => n.id === note.notebook_id)?.title ?? 'Chưa phân loại';
  const cover = note.cover_attachment_id ? attachments.find((a: any) => a.id === note.cover_attachment_id && isImageMime(a.mime)) : null;
  const parents = ancestors.filter(a => a.id !== note.id);
  const problem = localDraft ? null
    : saveState === 'error' ? 'Chưa lưu an toàn. Nội dung vẫn còn trong trình soạn thảo.'
    : saveState === 'backup' ? 'Chỉ có bản sao dự phòng trên thiết bị, chưa lên máy chủ.' : null;
  const savedText = localDraft || problem ? 'Chưa lưu' : saveState === 'saving' ? 'Đang lưu…' : dirty ? 'Đang sửa'
    : syncPending || saveState === 'local' ? 'Chờ đồng bộ' : saveState === 'saved' ? 'Đã lưu' : !online ? 'Ngoại tuyến' : '';
  const tagList = draft.tags.split(',').map(tag => tag.trim()).filter(Boolean);
  const run = (action: () => void) => () => { setMenuOpen(false); action(); };
  const item = 'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm hover:bg-hover';
  const tool = 'hn-tap text-muted hover:bg-hover hover:text-ink';
  const heading = 'mb-1.5 text-[13px] font-semibold';
  const toolbar = showEditor && !localDraft && <MarkdownToolbar docked={narrow} editorRef={editorRef} onPickImage={() => fileRef.current?.click()} />;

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
      <div className="hn-editor-header shrink-0 flex items-center sm:gap-1 px-1.5 sm:px-3 pt-2 pb-1">
        {!focusMode && <button type="button" aria-label="Danh sách" onClick={onBackToList} className="lg:hidden min-w-[44px] min-h-[44px] grid place-items-center rounded-lg text-muted hover:bg-hover"><ChevronLeft size={21} /></button>}
        {!narrow && toolbar}
        <span aria-live="polite" title={lastSaved ? 'Lần lưu gần nhất: ' + lastSaved : undefined} className={`ml-auto min-w-0 truncate px-1 text-[13px] ${savedText === 'Đã lưu' || savedText === 'Đang lưu…' || savedText === 'Đang sửa' ? 'text-muted' : 'text-warning font-medium'}`}>{savedText}</span>
        <SegmentedControl value={!canSplit && view === 'split' ? 'edit' : view} onChange={setView} ariaLabel="Chế độ xem"
          options={[{ value: 'edit' as const, label: 'Viết' }, ...(canSplit ? [{ value: 'split' as const, label: 'Chia đôi' }] : []), { value: 'preview' as const, label: 'Đọc' }]} />
        {focusMode && <button type="button" title="Thoát tập trung (Esc)" aria-label="Thoát tập trung" onClick={onToggleFocus} className={tool}><Minimize2 size={17} /></button>}
        <button type="button" title={note.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'} aria-label={note.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'} aria-pressed={note.is_favorite} onClick={onToggleFav} className={`${tool} max-sm:!hidden ${note.is_favorite ? '!text-accentink' : ''}`}><Star size={17} className={note.is_favorite ? 'fill-current' : ''} /></button>
        <button type="button" title="Chi tiết" aria-label="Chi tiết" aria-expanded={panelOpen} onClick={togglePanel} className={`${tool} ${panelOpen ? '!text-accentink bg-selected' : ''}`}><PanelRight size={17} /></button>
        <div ref={menuAnchorRef}>
          <button type="button" title="Menu thao tác" aria-label="Menu thao tác" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)} className={tool}><MoreHorizontal size={18} /></button>
          <MenuPopover open={menuOpen} anchorEl={menuAnchorRef.current} onClose={() => setMenuOpen(false)} align="right" width={224} label="Menu thao tác">
            <button type="button" role="menuitem" className={`${item} sm:hidden`} onClick={run(onToggleFav)}><Star size={15} /> {note.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'}</button>
            <button type="button" role="menuitem" className={item} onClick={run(onTogglePin)}><Pin size={15} /> {note.is_pinned ? 'Bỏ ghim' : 'Ghim'}</button>
            <button type="button" role="menuitem" className={item} onClick={run(() => setFindOpen(true))}><Search size={15} /> Tìm trong ghi chú</button>
            <button type="button" role="menuitem" className={item} onClick={run(onToggleFocus)}>{focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />} {focusMode ? 'Thoát tập trung' : 'Tập trung viết'}</button>
            {split && <button type="button" role="menuitemcheckbox" aria-checked={scrollSync} className={item} onClick={run(() => { const next = !scrollSync; setScrollSync(next); try { localStorage.setItem('hn-scroll-sync', next ? 'on' : 'off'); } catch {} })}><Link2 size={15} /> {scrollSync ? 'Tắt cuộn cùng nhau' : 'Cuộn cùng nhau'}</button>}
            <button type="button" role="menuitem" className={item} onClick={run(onOpenAI)}><Sparkles size={15} /> Trợ lý AI</button>
            <div className="my-1 border-t border-line" />
            <button type="button" role="menuitem" className={item} onClick={run(() => setIconPickerOpen(true))}><Smile size={15} /> Đổi biểu tượng</button>
            <button type="button" role="menuitem" className={item} onClick={run(() => coverRef.current?.click())}><ImagePlus size={15} /> {cover ? 'Đổi ảnh bìa' : 'Thêm ảnh bìa'}</button>
            {cover && <button type="button" role="menuitem" className={item} onClick={run(onClearCover)}><ImageOff size={15} /> Xóa ảnh bìa</button>}
            <button type="button" role="menuitem" className={item} onClick={run(onCreateChild)}><FilePlus2 size={15} /> Trang con mới</button>
            <button type="button" role="menuitem" className={item} onClick={run(onMove)}><FolderInput size={15} /> Di chuyển tới…</button>
            <button type="button" role="menuitem" className={item} onClick={run(onSaveAsTemplate)}><LayoutTemplate size={15} /> Lưu làm mẫu</button>
            <a href={`/api/notes/${note.id}/export`} role="menuitem" className={item} onClick={() => setMenuOpen(false)}><Download size={15} /> Xuất tệp .md</a>
            <div className="my-1 border-t border-line" />
            {note.deleted_at ? <>
              <button type="button" role="menuitem" className={item} onClick={run(onRestore)}><RotateCcw size={15} /> Khôi phục khỏi thùng rác</button>
              <button type="button" role="menuitem" className={`${item} text-danger`} onClick={run(onRequestDelete)}><Trash2 size={15} /> Xóa vĩnh viễn</button>
            </> : <button type="button" role="menuitem" className={`${item} text-danger`} onClick={run(onTrash)}><Trash2 size={15} /> Chuyển vào thùng rác</button>}
          </MenuPopover>
        </div>
      </div>
      {problem && <div role="alert" className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-2 bg-warningsoft text-warning text-sm">
        <AlertTriangle size={15} /><span className="flex-1 min-w-[150px]">{problem}</span><button type="button" onClick={onSave} className="min-h-[32px] font-semibold underline">Thử lại</button></div>}

      {findOpen && <div className="shrink-0 flex flex-wrap items-center gap-1 px-3 py-2 border-b border-line bg-surface" role="search" aria-label="Tìm trong ghi chú">
        <input ref={findInput} aria-label="Nội dung cần tìm" placeholder="Tìm trong ghi chú…" value={findQuery} onChange={e => { setFindQuery(e.target.value); setFindIndex(0); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setFindIndex(cycleIndex(safeFindIndex, e.shiftKey ? -1 : 1, matches.length)); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFindOpen(false); } }}
          className="flex-1 min-w-[110px] rounded-lg border border-line bg-bg px-2 min-h-[36px] text-sm"/>
        <span role="status" className="text-xs tabular-nums text-muted">{matches.length ? safeFindIndex+1 : 0}/{matches.length}{matches.length === 5000 ? '+' : ''}</span>
        <button type="button" aria-label="Kết quả trước" disabled={!matches.length} onClick={() => setFindIndex(cycleIndex(safeFindIndex,-1,matches.length))} className="min-w-[36px] min-h-[36px] grid place-items-center disabled:opacity-40"><ChevronUp size={16}/></button>
        <button type="button" aria-label="Kết quả tiếp theo" disabled={!matches.length} onClick={() => setFindIndex(cycleIndex(safeFindIndex,1,matches.length))} className="min-w-[36px] min-h-[36px] grid place-items-center disabled:opacity-40"><ChevronDown size={16}/></button>
        <button type="button" aria-label="Đóng tìm trong ghi chú" onClick={() => setFindOpen(false)} className="min-w-[36px] min-h-[36px] grid place-items-center"><X size={16}/></button>
      </div>}
      <input ref={fileRef} data-testid="note-attachment-upload" type="file" className="hidden" onChange={async e => { const f = e.target.files?.[0]; if (f) await handleFiles([f]); e.target.value = ''; }} />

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
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
      <div className={`shrink-0 w-full px-5 pt-3 ${split ? '' : 'max-w-[780px] mx-auto'}`}>
        <div className="hn-editor-crumb truncate text-[13px] text-muted">
          {nbName}{parents.map(p => <span key={p.id}> / <button type="button" className="hover:text-ink hover:underline" onClick={() => onSelectNote({ id: p.id, title: p.title })}>{p.title}</button></span>)}
          {tagList.map(tag => <span key={tag} className="ml-2">#{tag}</span>)}
        </div>
        <div ref={iconAnchorRef} className="flex items-center gap-2 mt-0.5">
          {note.icon && <button type="button" aria-label="Đổi biểu tượng trang" onClick={() => setIconPickerOpen(true)} className="shrink-0 rounded-lg hover:bg-hover"><PageIcon icon={note.icon} size={28} /></button>}
          <input value={draft.title} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }}
            className="flex-1 min-w-0 bg-transparent !outline-none font-bold tracking-tight text-[26px] sm:text-[32px] leading-snug placeholder:text-faint" placeholder="Tiêu đề" aria-label="Tiêu đề ghi chú" />
          <MenuPopover open={iconPickerOpen} anchorEl={iconAnchorRef.current} onClose={() => setIconPickerOpen(false)} align="left" width={300} label="Biểu tượng trang">
            <IconPicker value={note.icon} onChange={icon => { onChangeIcon(icon); }} onClose={() => setIconPickerOpen(false)} />
          </MenuPopover>
        </div>
      </div>
      <div className="flex-1 min-h-0 flex overflow-hidden" onPaste={onPaste} onDrop={onDrop} onDragOver={e => e.preventDefault()}>
        <div ref={splitRef} className="flex-1 flex flex-col md:flex-row overflow-hidden">
          <div style={split ? { flex: '0 0 ' + splitRatio + '%' } : undefined} className={`${!showEditor ? 'hidden' : split ? 'flex' : 'flex flex-1'} h-full min-w-0 flex-col overflow-hidden`}>
            <Editor ref={editorRef} findRequest={findOpen ? { query: findQuery, index: safeFindIndex } : null} readOnly={!!localDraft} visible={showEditor} live={view === 'edit' || !canSplit} onScrollPort={setEditorPort} value={draft.content} dark={dark} searchRequest={searchRequest}
              onChange={v => { setDraft({ ...draft, content: v }); setDirty(true); }} />
          </div>
          {split && <div role="separator" aria-label="Tỷ lệ chia đôi" aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(splitRatio)} tabIndex={0}
            className="relative shrink-0 w-2 cursor-col-resize touch-none border-l border-line hover:bg-accent focus-visible:bg-accent outline-none"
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
            </div>
          )}
        </div>
      </div>
      {narrow && toolbar}
      </div>
      {panelOpen && <aside aria-label="Chi tiết ghi chú" className={`shrink-0 w-[260px] overflow-y-auto bg-surface border-l border-line px-4 py-4 space-y-5 text-sm ${canSplit ? '' : 'absolute inset-y-0 right-0 z-10 shadow-[var(--hn-shadow)] !w-[min(300px,100%)]'}`}>
        <nav aria-label="Mục lục ghi chú">
          <h2 className={heading}>Mục lục</h2>
          {headings.length ? outline
            : <p className="text-muted">Chưa có tiêu đề.</p>}
        </nav>
        <div className="space-y-2">
          <h2 className={heading}>Sổ và thẻ</h2>
          <select value={note.notebook_id ?? ''} onChange={e => onChangeNotebook(e.target.value ? Number(e.target.value) : null)} aria-label="Chọn sổ" className="w-full min-h-[36px] rounded-lg border border-line bg-surface px-2">
            <option value="">Chưa phân loại</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}
          </select>
          <input value={draft.tags} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, tags: e.target.value }); setDirty(true); }} placeholder="Thẻ, cách nhau bằng dấu phẩy" aria-label="Thẻ" className="w-full min-h-[36px] rounded-lg border border-line bg-surface px-2.5 placeholder:text-faint" />
        </div>
        <div>
          <h2 className={heading}>Tệp đính kèm</h2>
          {attachments.map((a: any) => <div key={a.id} className="flex items-center">
            <a href={`/api/attachments/${a.id}/download`} className="flex-1 min-w-0 truncate underline">{a.original_name}</a>
            <button type="button" aria-label={`Xóa đính kèm ${a.original_name}`} onClick={() => onDeleteAttachment(a.id)} className={tool}><X size={14} /></button></div>)}
          <button type="button" disabled={!!localDraft} onClick={() => fileRef.current?.click()} className="min-h-[36px] inline-flex items-center gap-1.5 text-accentink font-medium disabled:opacity-50"><Paperclip size={14} /> Thêm tệp</button>
        </div>
        {backlinks.length > 0 && <div><h2 className={heading}>Được liên kết từ</h2>
          {backlinks.map((b: any) => <button key={b.id} type="button" className="block w-full min-h-[32px] truncate text-left text-accentink" onClick={() => onSelectNote(b)}>{b.title}</button>)}</div>}
        <div>
          <h2 className={heading}>Lịch sử</h2>
          {metaLoading ? <p role="status" className="text-muted">Đang tải…</p> : metaError ? <p role="alert" className="text-muted">{metaError} <button type="button" className="underline" onClick={onRetryMeta}>Thử lại</button></p>
            : versions.length === 0 ? <p className="text-muted">Chưa có phiên bản cũ.</p> : <div className="max-h-52 overflow-y-auto">{versions.map(v => (
              <button key={v.id} type="button" onClick={() => setDiffVersion(v)} title={v.title} aria-label={'So sánh phiên bản ' + fmtDateTime(v.created_at)} className="block w-full min-h-[32px] text-left hover:text-accentink">{fmtDateTime(v.created_at)}</button>))}</div>}
        </div>
        <div className="text-[13px] text-muted space-y-1">
          <p>{counts.words} từ · {counts.chars} ký tự</p>
          <p>Tạo {fmtDateTime(note.created_at)}</p>
          <div className="flex items-center" role="group" aria-label="Điều chỉnh cỡ chữ"><span className="flex-1">Cỡ chữ</span>
            <button type="button" aria-label="Giảm cỡ chữ" disabled={fontSize <= 12} onClick={() => setFontSize(v => clampFont(v - 1))} className={`${tool} disabled:opacity-40`}><Minus size={15} /></button>
            <button type="button" aria-label="Đặt lại cỡ chữ" title="Đặt lại" onClick={() => setFontSize(defaultFont)} className="tabular-nums">{fontSize}</button>
            <button type="button" aria-label="Tăng cỡ chữ" disabled={fontSize >= 24} onClick={() => setFontSize(v => clampFont(v + 1))} className={`${tool} disabled:opacity-40`}><Plus size={15} /></button></div>
        </div>
      </aside>}
      </div>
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
