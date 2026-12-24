import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import MenuPopover from './MenuPopover';
import { Pin, Star, SearchX, Trash2, PanelLeftClose, Folder, MoreHorizontal, Search, SquarePen, Library } from 'lucide-react';
import type { Note, Notebook } from '../lib/types';
import { fmtRelative, plainPreview } from '../lib/types';
import { SkeletonList, EmptyState } from './ui';
function dateGroup(value: string, today: Date) {
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  const day = (time: Date) => Date.UTC(time.getFullYear(),time.getMonth(),time.getDate());
  const age = (day(today) - day(date)) / 86400000;
  if (age <= 0) return 'Hôm nay';
  if (age === 1) return 'Hôm qua';
  if (age < 7) return 'Trong tuần qua';
  if (age < 30) return 'Trong tháng qua';
  return 'Trước đó';
}

export default memo(function NoteList({ notes, notebooks, notebookFilter, onSelectNotebook, loading, hasMore, loadingMore, onLoadMore, error, cached, onRetry, selectedId, onSelect, filterLabel, sort, setSort, onCreateNote, onTogglePin, onToggleFav, onTrash, width, onCollapse, onSearch, onLibrary, onCapture }: {
  onSearch: () => void; onLibrary: () => void; onCapture: () => void;
  notes: Note[]; loading: boolean; error: string; cached: boolean; onRetry: () => void; selectedId: number | null; onSelect: (n: Note) => void; filterLabel: string;
  notebooks: Notebook[]; notebookFilter: number | 'unfiled' | null; onSelectNotebook: (id: number | 'unfiled' | null) => void;
  sort: 'updated' | 'created' | 'title'; setSort: (s: 'updated' | 'created' | 'title') => void;
  onCreateNote: () => void; onTogglePin: (n: Note) => void; onToggleFav: (n: Note) => void; onTrash: (n: Note) => void;
  width: number; onCollapse: () => void;
  hasMore: boolean; loadingMore: boolean; onLoadMore: () => void;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  // Load the next page shortly before the end scrolls into view. The button
  // stays usable by keyboard and as a retry after a failed request.
  useEffect(() => {
    const button = moreRef.current;
    if (!button || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { observer.disconnect(); onLoadMore(); }
    }, { root: button.closest('.hn-list-scroll'), rootMargin: '600px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasMore, notes.length, onLoadMore]); // eslint-disable-line react-hooks/exhaustive-deps
  const [menuNote, setMenuNote] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const rows = useMemo(() => {
    const today = new Date();
    const ordered = sort === 'title' ? notes : [...notes.filter(note => note.is_pinned), ...notes.filter(note => !note.is_pinned)];
    return ordered.map(note => ({ note, group: sort === 'title' ? '' : note.is_pinned ? 'Đã ghim' : dateGroup(sort === 'created' ? note.created_at : note.updated_at, today) }));
  }, [notes, sort]);
  return (
    <section aria-labelledby="hn-note-list-heading" className="w-full lg:w-[min(var(--nl-w),36vw)] xl:w-[min(var(--nl-w),28vw)] shrink-0 flex flex-col bg-surface lg:border-r border-line overflow-hidden" style={{ ['--nl-w' as any]: `${width}px` }}>
      <div className="hn-list-header px-4 pt-4 pb-3 border-b border-line/80 shrink-0">
        <div className="flex items-center gap-1 mb-2">
          <h2 id="hn-note-list-heading" tabIndex={-1} className="font-display text-[27px] leading-tight font-semibold tracking-tight truncate flex-1">{filterLabel}</h2>
          {!loading && !error && <span className="text-xs tabular-nums text-muted bg-hover rounded-full px-2 py-1">{notes.length}{hasMore ? '+' : ''}</span>}
          <button type="button" onClick={onCollapse} aria-label="Thu gọn danh sách ghi chú" title="Thu gọn danh sách ghi chú" className="hidden lg:grid place-items-center min-h-[44px] min-w-[44px] rounded-xl text-muted hover:bg-hover"><PanelLeftClose size={17} /></button>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <label className="flex items-center gap-2 min-w-0" aria-label="Chọn notebook để xem">
          <Folder size={15} className="shrink-0 text-muted" />
          <select value={notebookFilter === null ? 'all' : String(notebookFilter)}
            onChange={event => {
              const value = event.target.value;
              onSelectNotebook(value === 'all' ? null : value === 'unfiled' ? 'unfiled' : Number(value));
            }}
            className="w-full min-w-0 min-h-[44px] rounded-xl border border-line bg-surface px-2 text-sm font-medium text-ink focus:border-accent focus:outline-none">
            <option value="all">Tất cả sổ</option>
            <option value="unfiled">Chưa phân loại</option>
            {notebooks.map(notebook => <option key={notebook.id} value={notebook.id}>{notebook.title}</option>)}
          </select>
        </label>
            <select value={sort} onChange={e => setSort(e.target.value as any)} aria-label="Sắp xếp ghi chú"
              className="min-h-[44px] rounded-xl border border-line bg-surface px-2 text-sm text-muted focus:border-accent focus:outline-none max-w-[145px]">
              <option value="updated">Mới sửa</option>
              <option value="created">Mới tạo</option>
              <option value="title">Tiêu đề A–Z</option>
            </select>
        </div>
      </div>
      <div className="hn-list-scroll flex-1 overflow-y-auto overscroll-contain px-2.5 pt-2.5" aria-busy={loading}>
        {error && <div role="alert" className="p-3 mb-2 rounded-lg bg-dangersoft text-danger text-xs break-words">{error} <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Thử lại</button></div>}
        {cached && <div role="status" className="p-2 mb-2 rounded-lg bg-warningsoft text-xs">Đang hiển thị bản lưu trên thiết bị. <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Tải lại</button></div>}
        {loading ? <SkeletonList /> : error && notes.length === 0 ? null : notes.length === 0 ? (
          <EmptyState icon={<SearchX size={20} />} title="Không có ghi chú nào"
            body="Thử đổi bộ lọc, từ khóa tìm kiếm, hoặc tạo ghi chú mới để bắt đầu."
            action={<div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={onCreateNote} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium">Ghi chú mới</button><button type="button" onClick={() => onSelectNotebook(null)} className="min-h-[40px] px-3 rounded-lg bg-hover text-sm">Xem tất cả</button></div>} />
        ) : rows.map(({note: n, group}, index) => {
          const selected = n.id === selectedId;
          return (
            <Fragment key={n.id}>
            {group && group !== rows[index-1]?.group && <h3 className="hn-date-group">{group}</h3>}
            <article onContextMenu={event => {
              const button = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
              if (!button) return;
              event.preventDefault(); setAnchor(button); setMenuNote(n.id);
            }}
              className={`hn-note-card group relative rounded-2xl px-3.5 py-3.5 mb-2 border transition-[background-color,border-color,box-shadow] ${selected ? 'bg-selected/70 border-accent/40 shadow-[inset_3px_0_0_var(--hn-accent)]' : 'bg-surface border-transparent hover:border-line hover:shadow-[0_4px_16px_rgba(30,48,37,0.06)]'}`}>
              <div className="flex items-start gap-2">
                <button type="button" onClick={() => onSelect(n)} aria-current={selected ? 'true' : undefined}
                  className="flex-1 min-w-0 min-h-[44px] text-left rounded-lg focus-visible:outline-2 focus-visible:outline-accent">
                  <span className={`font-semibold text-[15px] truncate flex items-center gap-1.5 ${selected ? 'text-accentink' : ''}`}>
                    {n.is_pinned && <Pin size={13} className="shrink-0 text-accent" />}
                    <span className="truncate">{n.title}</span>
                    {n.is_favorite && <Star size={13} className="shrink-0 text-amber-500 fill-amber-500" />}
                  </span>
                  <span className="block text-xs text-muted leading-relaxed mt-1" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {plainPreview(n.content) || 'Chưa có nội dung'}
                  </span>
                  <span className="flex items-center gap-2 mt-1.5 flex-wrap">
                    <span className="text-[11px] text-faint">{fmtRelative(n.updated_at)}</span>
                    {n.tags.slice(0, 3).map(t => (
                      <span key={t} className="text-[11px] max-w-full truncate px-1.5 py-0.5 rounded-md bg-hover text-muted">#{t}</span>
                    ))}
                  </span>
                </button>
                <div className="shrink-0">
                  <button type="button" aria-label={'Thao tác ' + n.title} aria-haspopup="menu" aria-expanded={menuNote === n.id}
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"
                    onClick={e => { setAnchor(e.currentTarget); setMenuNote(menuNote === n.id ? null : n.id); }}><MoreHorizontal size={17} /></button>
                  <MenuPopover open={menuNote === n.id} anchorEl={anchor} onClose={() => setMenuNote(null)} align="right" width={190}>
                    <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTogglePin(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover"><Pin size={15} />{n.is_pinned ? 'Bỏ ghim' : 'Ghim'}</button>
                    <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onToggleFav(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover"><Star size={15} />{n.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'}</button>
                    {!n.deleted_at && <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTrash(n); }} className="w-full flex items-center gap-2 p-2 rounded-lg text-sm text-danger hover:bg-dangersoft"><Trash2 size={15} />Thùng rác</button>}
                  </MenuPopover>
                </div>
              </div>
            </article>
            </Fragment>
          );
        })}
        {hasMore && !loading && (
          <button ref={moreRef} type="button" onClick={onLoadMore} disabled={loadingMore}
            className="w-full min-h-[44px] mb-3 rounded-xl border border-line text-sm font-medium text-accentink hover:bg-hover disabled:opacity-60">
            {loadingMore ? 'Đang tải…' : 'Tải thêm ghi chú'}
          </button>
        )}
      </div>
      <nav aria-label="Thao tác nhanh" className="hn-mobile-dock hn-safe-bottom lg:hidden">
        <button type="button" onClick={onLibrary}><Library size={20}/>Thư viện</button>
        <button type="button" onClick={onSearch} aria-label="Tìm kiếm"><Search size={20}/>Tìm kiếm</button>
        <button type="button" onClick={onCapture}><SquarePen size={20}/>Ghi nhanh</button>
        <button type="button" onClick={onCreateNote} aria-label="Tạo ghi chú mới" className="hn-compose">+ Tạo mới</button>
      </nav>
    </section>
  );
});
