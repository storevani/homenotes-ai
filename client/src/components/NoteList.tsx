import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Pin, Star, SearchX, Trash2, PanelLeftClose, MoreHorizontal, Search, Plus, Menu, RotateCcw } from 'lucide-react';
import type { Note } from '../lib/types';
import { fmtRelative, plainPreview } from '../lib/types';
import MenuPopover from './MenuPopover';
import { SkeletonList, EmptyState } from './ui';

export default memo(function NoteList({ notes, loading, hasMore, loadingMore, onLoadMore, error, cached, onRetry, selectedId, onSelect, filterLabel, sort, setSort, onCreateNote, onTogglePin, onToggleFav, onTrash, onRestore, onDelete, onEmptyTrash, trash, width, onCollapse, onSearch, onShowAll, onMenu, menuLabel, menuOpen }: {
  notes: Note[]; loading: boolean; error: string; cached: boolean; onRetry: () => void; selectedId: number | null; onSelect: (n: Note) => void; filterLabel: string;
  sort: 'updated' | 'created' | 'title'; setSort: (s: 'updated' | 'created' | 'title') => void;
  onCreateNote: () => void; onTogglePin: (n: Note) => void; onToggleFav: (n: Note) => void; onTrash: (n: Note) => void;
  trash: boolean; onRestore: (n: Note) => void; onDelete: (n: Note) => void; onEmptyTrash: () => void;
  width: number; onCollapse: () => void; onSearch: () => void; onShowAll: () => void;
  // Set while the sidebar is not on screen: this list then carries its button.
  onMenu: () => void; menuLabel: string; menuOpen: boolean;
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
  const rows = useMemo(() => sort === 'title' ? notes : [...notes.filter(note => note.is_pinned), ...notes.filter(note => !note.is_pinned)], [notes, sort]);
  const item = 'w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover';
  return (
    <section aria-labelledby="hn-note-list-heading" className="relative w-full lg:w-[min(var(--nl-w),36vw)] xl:w-[min(var(--nl-w),28vw)] shrink-0 flex flex-col bg-surface lg:border-r border-line overflow-hidden" style={{ ['--nl-w' as any]: `${width}px` }}>
      <div className="hn-list-header shrink-0 pt-2 pb-1 px-2 flex flex-wrap items-center">
        {menuLabel && <button type="button" onClick={onMenu} aria-label={menuLabel} aria-haspopup={menuLabel === 'Mở menu' ? 'dialog' : undefined} aria-expanded={menuOpen} className="hn-tap text-muted hover:bg-hover"><Menu size={19} /></button>}
        <h1 id="hn-note-list-heading" tabIndex={-1} className="outline-none font-bold tracking-tight truncate flex-1 px-3 text-[17px] max-lg:order-last max-lg:basis-full max-lg:text-[26px] max-lg:py-1">{filterLabel}</h1>
        <span className="flex-1 lg:hidden" />
        <select value={sort} onChange={e => setSort(e.target.value as any)} aria-label="Sắp xếp ghi chú"
          className="min-h-[34px] rounded-lg bg-transparent hover:bg-hover px-1 text-[13px] text-muted max-w-[104px]">
          <option value="updated">Mới sửa</option>
          <option value="created">Mới tạo</option>
          <option value="title">Tên A–Z</option>
        </select>
        {menuLabel && <button type="button" onClick={onSearch} aria-label="Tìm kiếm" className="hn-tap text-muted hover:bg-hover"><Search size={18} /></button>}
        {menuLabel && <button type="button" onClick={onCreateNote} aria-label="Tạo ghi chú mới" title="Ghi chú mới" className="hn-tap text-accentink hover:bg-hover max-lg:!hidden"><Plus size={19} /></button>}
        <button type="button" onClick={onCollapse} aria-label="Thu gọn danh sách ghi chú" title="Ẩn danh sách" className="hn-tap text-muted hover:bg-hover max-lg:!hidden"><PanelLeftClose size={16} /></button>
      </div>
      <div className="hn-list-scroll flex-1 overflow-y-auto overscroll-contain px-2" aria-busy={loading}>
        {error && <div role="alert" className="p-3 mb-2 rounded-lg bg-dangersoft text-danger text-xs break-words">{error} <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Thử lại</button></div>}
        {cached && <div role="status" className="p-2 mb-2 rounded-lg bg-warningsoft text-xs">Đang hiển thị bản lưu trên thiết bị. <button type="button" className="underline min-h-[32px]" onClick={onRetry}>Tải lại</button></div>}
        {trash && !loading && !cached && notes.length > 0 && <button type="button" onClick={onEmptyTrash} className="w-full min-h-[40px] mb-1 px-3 rounded-lg text-sm text-danger hover:bg-dangersoft inline-flex items-center gap-2"><Trash2 size={15} />Dọn sạch thùng rác</button>}
        {loading ? <SkeletonList /> : error && notes.length === 0 ? null : notes.length === 0 ? (
          <EmptyState icon={<SearchX size={20} />} title="Chưa có ghi chú nào ở đây" body=""
            action={<button type="button" onClick={onShowAll} className="min-h-[40px] px-3 rounded-lg bg-hover text-sm">Xem tất cả</button>} />
        ) : rows.map(n => {
          const selected = n.id === selectedId;
          return (
            <article key={n.id} onContextMenu={event => {
              const button = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
              if (!button) return;
              event.preventDefault(); setAnchor(button); setMenuNote(n.id);
            }} className={`hn-note-card group relative rounded-[10px] ${selected ? 'bg-selected' : 'hover:bg-hover'}`}>
              <button type="button" onClick={() => onSelect(n)} aria-current={selected ? 'true' : undefined} className="block w-full text-left rounded-[10px] px-3 py-[9px]">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate text-[14.5px] font-semibold">{n.title}</span>
                  {n.is_pinned && <Pin size={12} role="img" aria-label="Đã ghim" className="shrink-0 self-center text-muted" />}
                  {n.is_favorite && <Star size={12} role="img" aria-label="Yêu thích" className="shrink-0 self-center text-muted fill-current" />}
                  <span className="ml-auto shrink-0 text-xs text-muted">{fmtRelative(n.updated_at)}</span>
                </span>
                <span className="block truncate mt-0.5 pr-7 text-[13px] text-muted">{plainPreview(n.content) || 'Trống'}</span>
              </button>
              <button type="button" aria-label={'Thao tác ' + n.title} aria-haspopup="menu" aria-expanded={menuNote === n.id}
                className="hn-tap hn-reveal !min-w-[30px] !min-h-[30px] absolute right-1 bottom-0 text-muted"
                onClick={e => { setAnchor(e.currentTarget); setMenuNote(menuNote === n.id ? null : n.id); }}><MoreHorizontal size={16} /></button>
              <MenuPopover open={menuNote === n.id} anchorEl={anchor} onClose={() => setMenuNote(null)} align="right" width={190}>
                {n.deleted_at ? <>
                  <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onRestore(n); }} className={item}><RotateCcw size={15} />Khôi phục</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onDelete(n); }} className={`${item} text-danger`}><Trash2 size={15} />Xóa vĩnh viễn</button>
                </> : <>
                <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTogglePin(n); }} className={item}><Pin size={15} />{n.is_pinned ? 'Bỏ ghim' : 'Ghim'}</button>
                <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onToggleFav(n); }} className={item}><Star size={15} />{n.is_favorite ? 'Bỏ yêu thích' : 'Yêu thích'}</button>
                <button type="button" role="menuitem" onClick={() => { setMenuNote(null); onTrash(n); }} className={`${item} text-danger`}><Trash2 size={15} />Thùng rác</button>
                </>}
              </MenuPopover>
            </article>
          );
        })}
        {hasMore && !loading && (
          <button ref={moreRef} type="button" onClick={onLoadMore} disabled={loadingMore} className="w-full min-h-[44px] rounded-lg text-sm text-accentink hover:bg-hover disabled:opacity-60">
            {loadingMore ? 'Đang tải…' : 'Tải thêm ghi chú'}
          </button>
        )}
      </div>
      <button type="button" onClick={onCreateNote} aria-label="Tạo ghi chú mới" className="hn-compose lg:hidden absolute right-4 w-14 h-14 rounded-2xl bg-accent text-white grid place-items-center shadow-[var(--hn-shadow)]"><Plus size={24} /></button>
    </section>
  );
});
