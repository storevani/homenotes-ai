import { Pin, Star, SearchX, Trash2, PanelLeftClose, Folder } from 'lucide-react';
import type { Note, Notebook } from '../lib/types';
import { fmtRelative, plainPreview } from '../lib/types';
import { SkeletonList, EmptyState } from './ui';

export default function NoteList({ notes, notebooks, notebookFilter, onSelectNotebook, loading, selectedId, onSelect, filterLabel, sort, setSort, onCreateNote, onTogglePin, onToggleFav, onTrash, width, onCollapse }: {
  notes: Note[]; loading: boolean; selectedId: number | null; onSelect: (n: Note) => void; filterLabel: string;
  notebooks: Notebook[]; notebookFilter: number | 'unfiled' | null; onSelectNotebook: (id: number | 'unfiled' | null) => void;
  sort: 'updated' | 'created' | 'title'; setSort: (s: 'updated' | 'created' | 'title') => void;
  onCreateNote: () => void; onTogglePin: (n: Note) => void; onToggleFav: (n: Note) => void; onTrash: (n: Note) => void;
  width: number; onCollapse: () => void;
}) {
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
      <div className="flex-1 overflow-y-auto px-2 py-2.5">
        {loading ? <SkeletonList /> : notes.length === 0 ? (
          <EmptyState icon={<SearchX size={20} />} title="Không có ghi chú nào"
            body="Thử đổi bộ lọc, từ khóa tìm kiếm, hoặc tạo ghi chú mới để bắt đầu."
            action={<button type="button" onClick={onCreateNote} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium">Ghi chú mới</button>} />
        ) : notes.map(n => {
          const selected = n.id === selectedId;
          return (
            <article key={n.id} onClick={() => onSelect(n)}
              className={`group relative rounded-[12px] px-3 py-3 mb-1 cursor-pointer transition-colors ${selected ? 'bg-selected shadow-[inset_3px_0_0_var(--hn-accent)]' : 'hover:bg-hover/80'}`}>
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <h3 className={`font-medium text-sm truncate flex items-center gap-1.5 ${selected ? 'text-accentink' : ''}`}>
                    {n.is_pinned && <Pin size={13} className="shrink-0 text-accent" />}
                    <span className="truncate">{n.title}</span>
                    {n.is_favorite && <Star size={13} className="shrink-0 text-amber-500 fill-amber-500" />}
                  </h3>
                  <p className="text-xs text-muted leading-relaxed mt-1" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {plainPreview(n.content)}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                    <span className="text-[11px] text-faint">{fmtRelative(n.updated_at)}</span>
                    {n.tags.slice(0, 3).map(t => (
                      <span key={t} className="text-[11px] px-1.5 py-0.5 rounded-md bg-hover text-muted">#{t}</span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100" onClick={e => e.stopPropagation()}>
                  <button type="button" title={n.is_pinned ? 'Bỏ ghim' : 'Ghim'} aria-label={n.is_pinned ? 'Bỏ ghim' : 'Ghim'} onClick={() => onTogglePin(n)} className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-surface"><Pin size={14} className={n.is_pinned ? 'text-accent' : ''} /></button>
                  <button type="button" title={n.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'} aria-label={n.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'} onClick={() => onToggleFav(n)} className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-surface"><Star size={14} className={n.is_favorite ? 'text-amber-500 fill-amber-500' : ''} /></button>
                  {!n.deleted_at && (
                    <button type="button" title="Chuyển vào thùng rác" aria-label="Chuyển vào thùng rác" onClick={() => onTrash(n)} className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-dangersoft hover:text-danger"><Trash2 size={14} /></button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
