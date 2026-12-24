import { memo, useMemo, useRef, useState } from 'react';
import { Search, Plus, Folder, ChevronRight, ChevronDown, MoreHorizontal, Star, Trash2, FileText, Hash, X, Pencil, ListChecks, Settings, PanelLeftClose } from 'lucide-react';
import type { Notebook, TagCount, TreeNote } from '../lib/types';
import { useDialogFocus } from '../lib/dialogFocus';
import MenuPopover from './MenuPopover';

type Filter = '' | 'recent' | 'favorites' | 'pinned' | 'trash';
type NotebookFilter = number | 'unfiled' | null;
export type JoplinState = { tone: 'ok' | 'warn' | 'off'; text: string };

type SidebarProps = {
  notebooks: Notebook[]; notebookFilter: NotebookFilter; onSelectNotebook: (id: NotebookFilter) => void;
  newNotebook: string; setNewNotebook: (v: string) => void; onCreateNotebook: () => void;
  filter: Filter; setFilter: (f: Filter) => void; tags: TagCount[]; tagFilter: string; setTagFilter: (t: string) => void;
  onCreateNote: () => void; onSearch: () => void; onOpenTasks: () => void; onOpenSettings: () => void; onOpenJoplin: () => void;
  onRenameNotebook: (nb: Notebook) => void; onDeleteNotebook: (nb: Notebook) => void;
  mobileOpen: boolean; onCloseMobile: () => void; onCollapse: () => void; width: number; treeNotes: TreeNote[];
  joplin: JoplinState | null; online: boolean; syncPending: number; syncing: boolean;
};

const menuItem = 'w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover';

// Rendered in the mobile drawer or the desktop aside, each with its own state,
// so a menu always anchors to the button in the visible copy.
function SidebarBody(props: SidebarProps & { drawer?: boolean }) {
  const { notebooks, notebookFilter, onSelectNotebook, newNotebook, setNewNotebook, onCreateNotebook, filter, setFilter, tags, tagFilter, setTagFilter,
    onCreateNote, onSearch, onOpenTasks, onOpenSettings, onOpenJoplin, onRenameNotebook, onDeleteNotebook, onCloseMobile, onCollapse, treeNotes,
    joplin, online, syncPending, syncing, drawer } = props;
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [adding, setAdding] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const counts = useMemo(() => {
    const map = new Map<number | null, number>();
    for (const note of treeNotes) map.set(note.notebook_id, (map.get(note.notebook_id) ?? 0) + 1);
    return map;
  }, [treeNotes]);
  const row = (active: boolean) => `hn-row ${active ? 'is-active' : ''}`;
  const count = (value: number | undefined) => value ? <span className="ml-auto text-xs font-normal text-muted tabular-nums">{value}</span> : null;
  const then = (action: () => void) => () => { action(); onCloseMobile(); };
  const submit = () => { onCreateNotebook(); setAdding(false); };

  const tree = (parent: number | null, depth: number): React.ReactNode[] => notebooks.filter(n => n.parent_id === parent).map(n => {
    const nested = notebooks.some(k => k.parent_id === n.id), isClosed = closed.has(n.id);
    return (
      <div key={n.id}>
        <div className={`group ${row(notebookFilter === n.id)} !p-0 !gap-0`}>
          <button type="button" onClick={() => onSelectNotebook(n.id)} title={n.title}
            className="flex-1 min-w-0 self-stretch flex items-center gap-2.5 rounded-lg pr-1 text-left" style={{ paddingLeft: 10 + depth * 16 }}>
            <Folder size={16} className="shrink-0 opacity-70" /><span className="min-w-0 truncate">{n.title}</span>{count(counts.get(n.id))}
          </button>
          {nested && <button type="button" aria-label={(isClosed ? 'Mở rộng ' : 'Thu gọn ') + n.title} aria-expanded={!isClosed} className="hn-tap !min-w-[24px] text-muted"
            onClick={() => setClosed(prev => { const next = new Set(prev); if (!next.delete(n.id)) next.add(n.id); return next; })}>
            {isClosed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}
          <button type="button" aria-label={`Tùy chọn cho ${n.title}`} aria-haspopup="menu" aria-expanded={menuFor === n.id}
            onClick={e => { setMenuAnchor(e.currentTarget); setMenuFor(menuFor === n.id ? null : n.id); }}
            className="hn-tap hn-reveal !min-w-[26px] text-muted"><MoreHorizontal size={15} /></button>
          <MenuPopover open={menuFor === n.id} anchorEl={menuAnchor} onClose={() => setMenuFor(null)} align="right" width={176} label={`Tùy chọn sổ ${n.title}`}>
            <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuFor(null); onRenameNotebook(n); }}><Pencil size={14} /> Đổi tên</button>
            <button type="button" role="menuitem" className={`${menuItem} text-danger`} onClick={() => { setMenuFor(null); onDeleteNotebook(n); }}><Trash2 size={14} /> Xóa sổ</button>
          </MenuPopover>
        </div>
        {!isClosed && tree(n.id, depth + 1)}
      </div>
    );
  });
  const status = syncing ? 'Đang gửi thay đổi…' : syncPending ? `${syncPending} ghi chú chờ gửi` : !online ? 'Ngoại tuyến' : '';

  return (
    <div className="flex flex-col h-full px-2.5 pt-3">
      <div className={`flex items-center gap-0.5 pb-3 shrink-0 ${drawer ? '' : 'pl-2.5'}`}>
        {drawer && <button type="button" aria-label="Đóng menu" onClick={onCloseMobile} className="hn-tap text-muted hover:bg-hover"><X size={19} /></button>}
        <strong className="flex-1 min-w-0 truncate text-base tracking-tight">HomeNotes</strong>
        {!drawer && <button type="button" onClick={onCollapse} aria-label="Thu gọn sidebar" title="Ẩn cột này" className="hn-tap text-muted hover:bg-hover"><PanelLeftClose size={17} /></button>}
        <button type="button" onClick={then(onCreateNote)} aria-label="Tạo ghi chú mới" title="Ghi chú mới" className="hn-tap bg-accent text-white hover:brightness-110"><Plus size={18} /></button>
      </div>
      <button type="button" onClick={then(onSearch)} aria-label="Tìm kiếm" className="hn-row border border-line bg-surface text-muted shrink-0 mb-3">
        <Search size={15} /><span className="flex-1">Tìm kiếm</span>{!drawer && <kbd className="text-xs font-sans">Ctrl K</kbd>}
      </button>
      <div className="flex-1 min-h-0 overflow-y-auto pb-3">
        <nav aria-label="Điều hướng chính">
          <button type="button" aria-label="Tất cả ghi chú" className={row(notebookFilter === null && filter === '' && !tagFilter)} onClick={() => onSelectNotebook(null)}><FileText size={16} className="opacity-70" /> Tất cả ghi chú{count(treeNotes.length)}</button>
          <button type="button" aria-label="Yêu thích" className={row(filter === 'favorites')} onClick={then(() => setFilter('favorites'))}><Star size={16} className="opacity-70" /> Yêu thích{count(treeNotes.filter(n => n.is_favorite).length)}</button>
          <button type="button" className={row(false)} onClick={then(onOpenTasks)}><ListChecks size={16} className="opacity-70" /> Việc cần làm</button>
          <button type="button" className={row(filter === 'trash')} onClick={then(() => setFilter('trash'))}><Trash2 size={16} className="opacity-70" /> Thùng rác</button>
        </nav>
        <div className="flex items-center pl-2.5 mt-4 mb-0.5 text-xs font-semibold text-muted">
          <span className="flex-1">Sổ</span>
          <button type="button" aria-label="Thêm sổ" title="Thêm sổ" onClick={() => setAdding(v => !v)} className="hn-tap !min-w-[26px] !min-h-[26px] hover:bg-hover"><Plus size={15} /></button>
        </div>
        {adding && <form className="flex gap-1.5 my-1" onSubmit={e => { e.preventDefault(); submit(); }}>
          <input value={newNotebook} onChange={e => setNewNotebook(e.target.value)} placeholder="Tên sổ" aria-label="Tên sổ mới" autoFocus
            className="flex-1 min-w-0 min-h-[34px] rounded-lg border border-line bg-surface px-2.5 text-sm" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }} />
          <button type="submit" className="px-3 rounded-lg bg-accent text-white text-sm font-medium">Thêm</button>
        </form>}
        {tree(null, 0)}
        {!!counts.get(null) && <button type="button" className={row(notebookFilter === 'unfiled')} onClick={() => onSelectNotebook('unfiled')}><FileText size={16} className="opacity-70" /> Chưa phân loại{count(counts.get(null))}</button>}
        {tags.length > 0 && <>
          <button type="button" aria-expanded={tagsOpen || !!tagFilter} onClick={() => setTagsOpen(v => !v)} className="mt-4 mb-0.5 w-full min-h-[26px] flex items-center gap-1 pl-2.5 text-xs font-semibold text-muted">
            Thẻ {tagsOpen || tagFilter ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
          {(tagsOpen || tagFilter) && tags.map(t => (
            <button key={t.name} type="button" onClick={() => setTagFilter(tagFilter === t.name ? '' : t.name)} className={row(tagFilter === t.name)}>
              <Hash size={15} className="shrink-0 opacity-70" /><span className="truncate">{t.name}</span>{count(t.count)}
            </button>
          ))}
        </>}
      </div>
      <div className="shrink-0 border-t border-line pt-1.5 hn-safe-bottom">
        {status && <p role="status" className="px-2.5 py-1.5 text-xs text-warning">{status}</p>}
        {joplin && <button type="button" className="hn-row" onClick={then(onOpenJoplin)}>
          <span className={`w-2 h-2 mx-1 rounded-full shrink-0 ${joplin.tone === 'ok' ? 'bg-success' : joplin.tone === 'warn' ? 'bg-warning' : 'bg-linestrong'}`} /><span className="truncate">{joplin.text}</span></button>}
        <button type="button" className="hn-row" onClick={then(onOpenSettings)}><Settings size={16} className="opacity-70" /> Cài đặt</button>
      </div>
    </div>
  );
}

export default memo(function Sidebar(props: SidebarProps & { desktop: boolean }) {
  const { mobileOpen, onCloseMobile, width, desktop } = props;
  const drawerRef = useRef<HTMLElement>(null);
  useDialogFocus(mobileOpen, drawerRef, onCloseMobile);
  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-x-0 top-0 h-[var(--hn-workspace-height,100dvh)] z-40 xl:hidden">
          <div className="absolute inset-0 bg-black/35 anim-fade-in" onClick={onCloseMobile} />
          <aside ref={drawerRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Điều hướng ghi chú" className="hn-drawer absolute inset-y-0 left-0 w-[310px] max-w-[86vw] bg-sidebar shadow-[var(--hn-shadow)] anim-fade-in">
            <SidebarBody {...props} drawer />
          </aside>
        </div>
      )}
      {desktop && <aside className="hidden xl:block shrink-0 bg-sidebar border-r border-line overflow-hidden" style={{ width, maxWidth: '28vw' }}><SidebarBody {...props} /></aside>}
    </>
  );
});
