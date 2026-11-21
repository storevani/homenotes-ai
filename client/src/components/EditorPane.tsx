import { useEffect, useLayoutEffect, useRef, useState, lazy, Suspense } from 'react';
import {
  Star, Pin, Trash2, RotateCcw, Paperclip, History, Download, Clock, Link2, PenLine,
  Maximize2, Minimize2, MoreHorizontal, Check, Loader2, AlertTriangle, ChevronLeft, WifiOff, Sparkles,
  ImagePlus, LayoutTemplate, ImageOff, Search, X,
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

const MarkdownPreview = lazy(() => import('./MarkdownPreview'));
const VersionDiffModal = lazy(() => import('./VersionDiffModal'));
const DraftRecoveryModal = lazy(() => import('./DraftRecoveryModal'));

export default function EditorPane({ note, draft, setDraft, setDirty, dirty, saveState, lastSaved, onSave, notebooks,
  onChangeNotebook, onToggleFav, onTogglePin, onTrash, onRestore, onRequestDelete, view, setView,
  focusMode, onToggleFocus, dark, versions, backlinks, attachments, metaLoading, metaError, onRetryMeta, showVersions, setShowVersions,
  onRestoreVersion, onUploadAttachment, onDeleteAttachment, onSelectNote, onCreateNote, online, localDraft, onRestoreLocalDraft, onDiscardLocalDraft, onCopyLocalDraft, onToggleTask, onOpenAI,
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
  onCreateNote: () => void; online: boolean;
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
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const iconAnchorRef = useRef<HTMLDivElement>(null);
  const [diffVersion, setDiffVersion] = useState<NoteVersion | null>(null);
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 768);
  useEffect(() => {
    const h = () => setIsDesktop(window.innerWidth >= 768);
    window.addEventListener('resize', h); return () => window.removeEventListener('resize', h);
  }, []);
  useEffect(() => {
    setDiffVersion(null); setMenuOpen(false); setIconPickerOpen(false); setRecoveryOpen(false);
  }, [note?.id]);
  useEffect(() => {
    if (!note || view !== 'split' || !isDesktop || !scrollSync || !editorPort || !previewPort) return;
    return connectScrollSync(editorPort, previewPort);
  }, [note?.id, view, isDesktop, scrollSync, editorPort, previewPort]);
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
      <main className="flex-1 flex flex-col overflow-hidden bg-bg">
        <EmptyState icon={<PenLine size={22} />} title="Chưa chọn ghi chú"
          body="Chọn một ghi chú trong danh sách, hoặc tạo ghi chú mới để bắt đầu viết."
          action={<button type="button" onClick={onCreateNote} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium">Ghi chú mới</button>} />
      </main>
    );
  }

  const nbName = notebooks.find(n => n.id === note.notebook_id)?.title ?? 'Không notebook';
  const counts = countWords(draft.content);
  const cover = note.cover_attachment_id ? attachments.find((a: any) => a.id === note.cover_attachment_id && isImageMime(a.mime)) : null;
  const parents = ancestors.filter(a => a.id !== note.id);
  // A legacy desktop 'split' preference falls back to edit on mobile.
  const showEditor = view !== 'preview';
  const showPreview = view === 'preview' || (view === 'split' && isDesktop);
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
    <main className="flex-1 flex flex-col overflow-hidden bg-bg min-w-0">
      {/* Cover image */}
      {cover && (
        <div className="relative shrink-0 group">
          <img src={`/api/attachments/${cover.id}/download`} alt="Ảnh bìa" className="w-full h-36 sm:h-44 object-cover" />
          <div className="absolute right-3 top-3 hidden group-hover:flex gap-1.5">
            <button type="button" onClick={() => coverRef.current?.click()} className="min-h-[32px] px-3 rounded-lg bg-black/60 text-white text-xs font-medium">Đổi ảnh bìa</button>
            <button type="button" onClick={onClearCover} className="min-h-[32px] px-3 rounded-lg bg-black/60 text-white text-xs font-medium inline-flex items-center gap-1"><ImageOff size={13} /> Xóa ảnh bìa</button>
          </div>
        </div>
      )}
      <input ref={coverRef} type="file" className="hidden" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (f) onSetCover(f); e.target.value = ''; }} />
      {/* Header */}
      <div className="px-3 sm:px-5 pt-3 pb-2 border-b border-line bg-surface shrink-0">
        <div className="flex items-center gap-2 text-xs text-muted">
          {!focusMode && <button type="button" className="xl:hidden inline-flex items-center gap-1 min-h-[32px] whitespace-nowrap shrink-0" onClick={() => onSelectNote(null)}><ChevronLeft size={14} /> Danh sách</button>}
          <span className="truncate">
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
        <div className="flex items-center gap-2 mt-1.5">
          <div className="relative shrink-0" ref={iconAnchorRef}>
            <button type="button" title="Đổi biểu tượng trang" aria-label="Đổi biểu tượng trang" aria-haspopup="menu" aria-expanded={iconPickerOpen}
              onClick={() => setIconPickerOpen(o => !o)}
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover">
              <PageIcon icon={note.icon} size={22} />
            </button>
            <MenuPopover open={iconPickerOpen} anchorEl={iconAnchorRef.current} onClose={() => setIconPickerOpen(false)} align="left" width={300} label="Biểu tượng trang">
              <IconPicker value={note.icon} onChange={icon => { onChangeIcon(icon); }} onClose={() => setIconPickerOpen(false)} />
            </MenuPopover>
          </div>
          <input value={draft.title} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }}
            className="flex-1 min-w-0 bg-transparent outline-none font-bold tracking-tight text-xl sm:text-2xl placeholder:text-faint" placeholder="Tiêu đề ghi chú…" aria-label="Tiêu đề ghi chú" />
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
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuOpen(false); onSaveAsTemplate(); }}><LayoutTemplate size={14} /> Lưu làm mẫu</button>
            </MenuPopover>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          <button type="button" className="min-h-[36px] px-2 rounded-lg text-xs text-muted hover:bg-hover md:hidden"
            aria-expanded={metadataOpen} onClick={() => setMetadataOpen(v => !v)}>Notebook / Tags {metadataOpen ? '−' : '+'}</button>
          <div className={`${metadataOpen ? 'flex' : 'hidden'} md:flex gap-2 flex-wrap flex-1 min-w-0`}>
          <select value={note.notebook_id ?? ''} onChange={e => onChangeNotebook(e.target.value ? Number(e.target.value) : null)} aria-label="Chọn notebook"
            className="min-h-[36px] rounded-[10px] border border-line bg-surface px-2.5 text-sm focus:border-accent focus:outline-none max-w-[180px]">
            <option value="">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}
          </select>
          <input value={draft.tags} readOnly={!!localDraft} onChange={e => { setDraft({ ...draft, tags: e.target.value }); setDirty(true); }} placeholder="Tags, cách nhau bằng dấu phẩy"
            className="flex-1 min-w-[140px] min-h-[36px] rounded-[10px] border border-line bg-surface px-2.5 text-sm placeholder:text-faint focus:border-accent focus:outline-none" aria-label="Tags" />
          </div>
          <SegmentedControl value={!isDesktop && view === 'split' ? 'edit' : view}
            onChange={setView} ariaLabel="Chế độ xem"
            options={isDesktop
              ? [{ value: 'edit' as const, label: 'Soạn thảo' }, { value: 'preview' as const, label: 'Xem trước' }, { value: 'split' as const, label: 'Chia đôi' }]
              : [{ value: 'edit' as const, label: 'Soạn thảo' }, { value: 'preview' as const, label: 'Xem trước' }]} />
          {view === 'split' && isDesktop && <button type="button" aria-pressed={scrollSync}
            title={scrollSync ? 'Tắt đồng bộ cuộn' : 'Bật đồng bộ cuộn'}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-xs ${scrollSync ? 'bg-selected text-accentink' : 'text-muted hover:bg-hover'}`}
            onClick={() => { const next = !scrollSync; setScrollSync(next); try { localStorage.setItem('hn-scroll-sync', next ? 'on' : 'off'); } catch {} }}>
            <Link2 size={15} /> Đồng bộ cuộn
          </button>}
        </div>
      </div>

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
        <div className={`flex-1 flex flex-col md:flex-row overflow-hidden ${focusMode && view !== 'split' ? 'max-w-[860px] w-full mx-auto border-x border-line' : ''}`}>
          <div className={`${!showEditor ? 'hidden' : view === 'split' && isDesktop ? 'flex w-1/2 border-r border-line' : 'flex flex-1'} h-full min-w-0 flex-col overflow-hidden`}>
            <Editor ref={editorRef} readOnly={!!localDraft} visible={showEditor} onScrollPort={setEditorPort} value={draft.content} dark={dark} searchRequest={searchRequest}
              onChange={v => { setDraft({ ...draft, content: v }); setDirty(true); }} />
          </div>
          {showPreview && (
            <div className={`${view === 'split' && isDesktop ? 'w-1/2' : 'flex-1'} h-full min-w-0 flex flex-col overflow-hidden`}>
              <Suspense fallback={<div className="flex-1 flex items-center justify-center text-sm text-muted">Đang dựng bản xem trước…</div>}>
                <MarkdownPreview markdown={draft.content} onScrollPort={setPreviewPort} dark={dark} attachments={attachments} searchRequest={searchRequest}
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
      <div className="border-t border-line bg-surface px-3 sm:px-5 py-2 hn-safe-bottom flex items-center gap-3 flex-wrap text-xs text-muted shrink-0">
        <span>{counts.words} từ · {counts.chars} ký tự</span>
        <span className="inline-flex items-center gap-1"><Clock size={12} /> Tạo {fmtDateTime(note.created_at)}</span>
        <label className="inline-flex items-center gap-1 cursor-pointer text-accentink font-medium min-h-[32px]"><Paperclip size={13} /> Đính kèm ({attachments.length})<input data-testid="note-attachment-upload" aria-label="Tải tệp đính kèm" type="file" className="hidden" onChange={async e => { const f = e.target.files?.[0]; if (f) await handleFiles([f]); e.target.value = ''; }} /></label>
        {attachments.map((a: any) => (
          <span key={a.id} className="inline-flex items-center gap-1 bg-hover rounded-full px-2 py-1 text-xs">
            <a href={`/api/attachments/${a.id}/download`} className="underline truncate max-w-[140px]">{a.original_name}</a>
            <button type="button" aria-label={`Xóa đính kèm ${a.original_name}`} onClick={() => onDeleteAttachment(a.id)} className="min-w-[20px] min-h-[20px]">×</button>
          </span>
        ))}
        <button type="button" onClick={() => setShowVersions(!showVersions)} className="inline-flex items-center gap-1 min-h-[32px]"><History size={13} /> Lịch sử ({versions.length})</button>
        <a href={`/api/notes/${note.id}/export`} className="inline-flex items-center gap-1 text-accentink min-h-[32px]"><Download size={13} /> Export .md</a>
        <span className="ml-auto hidden xl:inline">Ctrl+S để lưu · Ctrl+K để tìm nhanh</span>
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
