import { useState } from 'react';
import MenuPopover from './MenuPopover';
import { Pin, Star, SearchX, Trash2, PanelLeftClose, Folder, MoreHorizontal } from 'lucide-react';
import type { Note, Notebook } from '../lib/types';
import { fmtRelative, plainPreview } from '../lib/types';
import { SkeletonList, EmptyState } from './ui';

export default function NoteList({ notes, notebooks, notebookFilter, onSelectNotebook, loading, error, cached, onRetry, selectedId, onSelect, filterLabel, sort, setSort, onCreateNote, onTogglePin, onToggleFav, onTrash, width, onCollapse }: {
  notes: Note[]; loading: boolean; error: string; cached: boolean; onRetry: () => void; selectedId: number | null; onSelect: (n: Note) => void; filterLabel: string;
  notebooks: Notebook[]; notebookFilter: number | 'unfiled' | null; onSelectNotebook: (id: number | 'unfiled' | null) => void;
  sort: 'updated' | 'created' | 'title'; setSort: (s: 'updated' | 'created' | 'title') => void;
  onCreateNote: () => void; onTogglePin: (n: Note) => void; onToggleFav: (n: Note) => void; onTrash: (n: Note) => void;
  width: number; onCollapse: () => void;
}) {
  const [menuNote, setMenuNote] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <section className="w-full lg:w-[var(--nl-w)] shrink-0 flex flex-col bg-surface border-r border-line overflow-hidden" style={{ ['--nl-w' as any]: `${width}px` }}>
      <div className="px-4 pt-4 pb-3 border-b border-line/80 shrink-0">
        <label className="flex items-center gap-2 mb-3" aria-label="Chọn notebook để xem">
          <Folder size={15} className="shrink-0 text-muted" />
          <select value={notebookFilter === null ? 'all' : String(notebookFilter)}
            onChange={event => {
              const value = event.target.value;
              onSelectNotebook(value === 'all' ? null : value === 'unfiled' ? 'unfiled' : Number(value));
            }}
            className="w-full min-w-0 min-h-[34px] rounded-[10px] border border-line bg-bg px-2.5 text-sm font-medium text-ink focus:border-accent focus:outline-none">
            <option value="all">Tất cả notebook</option>
            <option value="unfiled">Chưa phân loại</option>
            {notebooks.map(notebook => <option key={notebook.id} value={notebook.id}>{notebook.title}</option>)}
          </select>
        </label>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold truncate">{filterLabel}</h2>
          <div className="flex items-center gap-1 shrink-0">
            <select value={sort} onChange={e => setSort(e.target.value as any)} aria-label="Sắp xếp ghi chú"
              className="min-h-[32px] rounded-lg border border-line bg-surface px-2 text-xs text-muted focus:border-accent focus:outline-none">
              <option value="updated">Mới sửa nhất</option>
              <option value="created">Mới tạo nhất</option>
              <option value="title">Tiêu đề A–Z</option>
            </select>
            <button type="button" title="Thu gọn danh sách (tập trung viết)" aria-label="Thu gọn danh sách ghi chú" onClick={onCollapse}
              className="hidden lg:inline-flex min-w-[32px] min-h-[32px] items-center justify-center rounded-lg text-muted hover:bg-hover"><PanelLeftClose size={15} /></button>
          </div>
        </div>
        <p className="text-xs text-muted mt-1">{loading ? 'Đang tải…' : `${notes.length} ghi chú`}</p>
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-2.5" aria-busy={loading}>
        {error && <div role="alert" className="p-3 mb-2 rounded-lg bg-dangersoft text-danger text-xs break-words">{error} <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Thử lại</button></div>}
        {cached && <div role="status" className="p-2 mb-2 rounded-lg bg-warningsoft text-xs">Đang hiển thị bản lưu trên thiết bị. <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Tải lại</button></div>}
        {loading ? <SkeletonList /> : error && notes.length === 0 ? null : notes.length === 0 ? (
          <EmptyState icon={<SearchX size={20} />} title="Không có ghi chú nào"
            body="Thử đổi bộ lọc, từ khóa tìm kiếm, hoặc tạo ghi chú mới để bắt đầu."
            action={<div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={onCreateNote} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium">Ghi chú mới</button><button type="button" onClick={() => onSelectNotebook(null)} className="min-h-[40px] px-3 rounded-lg bg-hover text-sm">Xem tất cả</button></div>} />
        ) : notes.map(n => {
          const selected = n.id === selectedId;
          return (
            <article key={n.id}
              className={`group relative rounded-[12px] px-3 py-3 mb-1 transition-colors ${selected ? 'bg-selected shadow-[inset_3px_0_0_var(--hn-accent)]' : 'hover:bg-hover/80'}`}>
              <div className="flex items-start gap-2">
                <button type="button" onClick={() => onSelect(n)} aria-current={selected ? 'true' : undefined}
                  className="flex-1 min-w-0 text-left rounded-lg focus-visible:outline-2 focus-visible:outline-accent">
                  <span className={`font-medium text-sm truncate flex items-center gap-1.5 ${selected ? 'text-accentink' : ''}`}>
                    {n.is_pinned && <Pin size={13} className="shrink-0 text-accent" />}
                    <span className="truncate">{n.title}</span>
                    {n.is_favorite && <Star size={13} className="shrink-0 text-amber-500 fill-amber-500" />}
                  </span>
                  <span className="block text-xs text-muted leading-relaxed mt-1" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {plainPreview(n.content)}
                  </span>
                  <span className="flex items-center gap-2 mt-1.5 flex-wrap">
                    <span className="text-[11px] text-faint">{fmtRelative(n.updated_at)}</span>
                    {n.tags.slice(0, 3).map(t => (
                      <span key={t} className="text-[11px] px-1.5 py-0.5 rounded-md bg-hover text-muted">#{t}</span>
                    ))}
                  </span>
                </button>
                <div className="shrink-0">
                  <button type="button" aria-label={'Thao tác ' + n.title} aria-haspopup="menu" aria-expanded={menuNote === n.id}
                    className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"
                    onClick={e => { setAnchor(e.currentTarget); setMenuNote(menuNote === n.id ? null : n.id); }}><MoreHorizontal size={17} /></button>
                  <MenuPopover open={menuNote === n.id} anchorEl={anchor} onClose={() => setMenuNote(null)} align="right" width={190}>
                    <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTogglePin(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover"><Pin size={15} />{n.is_pinned ? 'Bỏ ghim' : 'Ghim'}</button>
                    <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onToggleFav(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover"><Star size={15} />{n.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'}</button>
                    {!n.deleted_at && <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTrash(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm text-danger hover:bg-dangersoft"><Trash2 size={15} />Thùng rác</button>}
                  </MenuPopover>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
