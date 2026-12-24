import { memo, useRef, useState } from 'react';
import {
  NotebookPen, Search, Plus, Folder, FolderOpen, ChevronRight, ChevronDown, MoreHorizontal,
  Star, Pin, Trash2, Clock, FileText, Hash, Shield, Sparkles, HardDrive, X, LogOut, Pencil,
  LayoutTemplate, FilePlus2, FolderUp, Download, ListChecks,
} from 'lucide-react';
import type { Notebook, TagCount, TreeNote, Template } from '../lib/types';
import { SectionLabel } from './ui';
import { useDialogFocus } from '../lib/dialogFocus';
import MenuPopover from './MenuPopover';

type Filter = '' | 'recent' | 'favorites' | 'pinned' | 'trash';
type NotebookFilter = number | 'unfiled' | null;

type SidebarProps = {
  notebooks: Notebook[]; notebookFilter: NotebookFilter; onSelectNotebook: (id: NotebookFilter) => void;
  newNotebook: string; setNewNotebook: (v: string) => void; onCreateNotebook: () => void;
  filter: Filter; setFilter: (f: Filter) => void; tags: TagCount[]; tagFilter: string; setTagFilter: (t: string) => void;
  onCreateNote: () => void; onOpenSecurity: () => void; onImport: (f: File) => void;
  onImportFolder: (files: FileList) => void; folderImportBusy: boolean;
  user: any; onLogout: () => void; mobileOpen: boolean; onCloseMobile: () => void; collapsed: boolean; width: number;
  onRenameNotebook: (nb: Notebook) => void; onDeleteNotebook: (nb: Notebook) => void; onOpenBackup: () => void;
  onOpenAI: () => void; onOpenTasks: () => void;
  treeNotes: TreeNote[]; selectedNoteId: number | null; onSelectNote: (n: TreeNote) => void;
  onMoveNote: (dragId: number, parentId: number | null, beforeId: number | null, afterId: number | null, notebookId?: number | null) => void;
  onCreateChildNote: (parentId: number) => void; onOpenMoveMenu: (n: TreeNote) => void;
  templates: Template[]; onCreateFromTemplate: (t: Template) => void; onOpenTemplates: () => void;
  onInstallApp: () => void; installAvailable: boolean; syncPending: number; syncing: boolean;
};

// SidebarBody: the sidebar's actual content (buttons, nav, notebook tree,
// tools, user row). It is rendered TWICE — once in the mobile drawer, once
// in the desktop aside — so it must be a real component with its OWN state:
// sharing one rendered `content` element (and one anchor ref) between the
// two shells meant the "New" menu's anchor ref pointed at whichever shell
// mounted last. On mobile that is the HIDDEN desktop aside (rect 0,0,0,0),
// so the menu rendered zero-width at the top-left corner. Each instance
// now owns its menu/drag/collapse state; only one instance is visible and
// interactive at a time, so the states never fight.
function SidebarBody(props: SidebarProps) {
  const { notebooks, notebookFilter, onSelectNotebook, newNotebook, setNewNotebook, onCreateNotebook,
    filter, setFilter, tags, tagFilter, setTagFilter, onCreateNote, onOpenSecurity, onImport, onImportFolder, folderImportBusy, user, onLogout,
    onCloseMobile, collapsed, onRenameNotebook, onDeleteNotebook, onOpenBackup, onOpenAI, onOpenTasks,
    treeNotes, selectedNoteId, onSelectNote, onMoveNote, onCreateChildNote, onOpenMoveMenu,
    templates, onCreateFromTemplate, onOpenTemplates, onInstallApp, installAvailable, syncPending, syncing } = props;
  const [collapsedNodes, setCollapsedNodes] = useState<Set<number>>(new Set());
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [addingNotebook, setAddingNotebook] = useState(false);
  // Anchor of the "New" menu, taken from the trigger that was actually
  // clicked (see the chevron onClick below): an event-derived anchor always
  // belongs to the visible instance. The ref is only a fallback.
  const [newMenuAnchor, setNewMenuAnchor] = useState<HTMLElement | null>(null);
  // Shared drag state for every PageTree below: a note dragged from one
  // notebook's tree must still be droppable in another notebook's tree.
  const newMenuAnchorRef = useRef<HTMLDivElement>(null);
  const toggleNode = (id: number) => setCollapsedNodes(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const navItem = (active: boolean) => `w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border-l-[3px] text-sm ${active ? 'border-accent bg-selected text-accentink font-semibold' : 'border-transparent text-muted hover:bg-hover hover:text-ink'}`;
  const tree = (parent: number | null, depth: number): React.ReactNode[] => notebooks.filter(n => n.parent_id === parent).map(n => {
    const kids = notebooks.filter(k => k.parent_id === n.id);
    const isCollapsed = collapsedNodes.has(n.id);
    return (
      <div key={n.id}>
        <div className={`group flex items-center gap-0.5 rounded-[10px] pr-1 ${notebookFilter === n.id ? 'bg-selected' : 'hover:bg-hover'}`}>
          {kids.length > 0 ? (
            <button type="button" aria-label={isCollapsed ? 'Mở rộng' : 'Thu gọn'} onClick={() => toggleNode(n.id)} className="min-w-[24px] min-h-[28px] inline-flex items-center justify-center text-muted">
              {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>
          ) : <span className="min-w-[24px]" />}
          <button type="button" onClick={() => onSelectNotebook(n.id)}
            className={`flex-1 min-w-0 text-left px-1.5 py-2 text-sm truncate ${notebookFilter === n.id ? 'text-accentink font-medium' : ''}`}
            style={{ paddingLeft: depth * 12 }}>
            <span className="inline-flex items-center gap-2 min-w-0 max-w-full">
              {kids.length > 0 && !isCollapsed ? <FolderOpen size={15} className="shrink-0 text-muted" /> : <Folder size={15} className="shrink-0 text-muted" />}
              <span className="min-w-0 truncate">{n.title}</span>
            </span>
          </button>
          <div className="relative shrink-0">
            <button type="button" aria-label={`Tùy chọn cho ${n.title}`} aria-haspopup="menu" aria-expanded={menuFor === n.id}
              onClick={e => { setMenuAnchor(e.currentTarget); setMenuFor(menuFor === n.id ? null : n.id); }}
              className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-hover">
              <MoreHorizontal size={15} />
            </button>
          </div>
          <MenuPopover open={menuFor === n.id} anchorEl={menuAnchor} onClose={() => setMenuFor(null)} align="right" width={176} label={`Tùy chọn notebook ${n.title}`}>
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuFor(null); onRenameNotebook(n); }}><Pencil size={14} /> Đổi tên</button>
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-danger hover:bg-dangersoft" onClick={() => { setMenuFor(null); onDeleteNotebook(n); }}><Trash2 size={14} /> Xóa notebook</button>
          </MenuPopover>
        </div>
        {!isCollapsed && tree(n.id, depth + 1)}
      </div>
    );
  });

  return (
    <div className="flex flex-col h-full overflow-y-auto px-3 py-4">
      <div className={`flex items-center gap-2.5 px-1 pb-5 ${collapsed ? 'justify-center' : ''}`}>
        <span className="w-10 h-10 rounded-[13px] bg-accent text-white inline-flex items-center justify-center shrink-0 shadow-[var(--hn-shadow)]"><NotebookPen size={20} strokeWidth={1.8} /></span>
        {!collapsed && <div className="min-w-0">
          <span className="block font-display text-[22px] leading-none font-semibold tracking-tight truncate">HomeNotes</span>
          <span className="block text-[10px] uppercase tracking-[0.18em] text-muted mt-1">Không gian của bạn</span>
        </div>}
      </div>
      {!collapsed && <div className="hn-theme-art" aria-hidden="true" />}
      <div className="relative" ref={newMenuAnchorRef} data-new-menu-anchor>
        <div className={`flex gap-1.5 ${collapsed ? 'flex-col' : ''}`}>
          <button type="button" onClick={onCreateNote} title="Ghi chú mới"
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-accent hover:brightness-110 active:brightness-95 text-white text-sm font-semibold shadow-[var(--hn-shadow)]">
            <Plus size={16} />{!collapsed && 'Ghi chú mới'}
          </button>
          <button type="button" aria-label="Thêm lựa chọn tạo mới" title="Tạo từ mẫu / trang con" aria-haspopup="menu" aria-expanded={newMenuOpen}
            onClick={e => { setNewMenuAnchor(e.currentTarget.closest('[data-new-menu-anchor]') as HTMLElement | null); setNewMenuOpen(o => !o); }}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl bg-accent hover:brightness-110 text-white">
            <ChevronDown size={16} />
          </button>
        </div>
        <MenuPopover open={newMenuOpen} anchorEl={newMenuAnchor ?? newMenuAnchorRef.current} onClose={() => setNewMenuOpen(false)} align="left" width={240} label="Tạo mới">
          <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setNewMenuOpen(false); onCreateNote(); }}><FileText size={14} /> Ghi chú mới</button>
          {selectedNoteId !== null && (
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setNewMenuOpen(false); onCreateChildNote(selectedNoteId); }}><FilePlus2 size={14} /> Trang con của ghi chú đang chọn</button>
          )}
          <div className="my-1 border-t border-line" />
          <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-muted">Mới từ mẫu</p>
          {templates.length === 0 && <p className="px-2.5 py-1.5 text-xs text-muted">Chưa có mẫu nào.</p>}
          {templates.map(t => (
            <button key={t.id} type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setNewMenuOpen(false); onCreateFromTemplate(t); }}>
              <LayoutTemplate size={14} className="text-muted shrink-0" /><span className="truncate">{t.title}</span>
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setNewMenuOpen(false); onOpenTemplates(); }}><LayoutTemplate size={14} /> Quản lý mẫu…</button>
        </MenuPopover>
      </div>
      <nav aria-label="Điều hướng chính">
        <SectionLabel>Điều hướng</SectionLabel>
        <button type="button" aria-label="Tất cả ghi chú" className={navItem(notebookFilter === null && filter === '' && !tagFilter)} onClick={() => onSelectNotebook(null)}><FileText size={16} className="shrink-0 text-muted" />{!collapsed && 'Tất cả ghi chú'}</button>
        <button type="button" className={navItem(filter === 'recent')} onClick={() => { setFilter('recent'); onCloseMobile(); }}><Clock size={16} className="shrink-0 text-muted" />{!collapsed && 'Gần đây'}</button>
        <button type="button" className={navItem(false)} onClick={() => { onOpenTasks(); onCloseMobile(); }}><ListChecks size={16} className="shrink-0 text-muted" />{!collapsed && 'Task Center'}</button>
        <button type="button" className={navItem(filter === 'favorites')} onClick={() => { setFilter('favorites'); onCloseMobile(); }}><Star size={16} className="shrink-0 text-muted" />{!collapsed && 'Yêu thích'}</button>
        <button type="button" className={navItem(filter === 'pinned')} onClick={() => { setFilter('pinned'); onCloseMobile(); }}><Pin size={16} className="shrink-0 text-muted" />{!collapsed && 'Đã ghim'}</button>
        <button type="button" className={navItem(filter === 'trash')} onClick={() => { setFilter('trash'); onCloseMobile(); }}><Trash2 size={16} className="shrink-0 text-muted" />{!collapsed && 'Thùng rác'}</button>
      </nav>
      {!collapsed && (
        <>
          <SectionLabel>Notebooks</SectionLabel>
          <div className="space-y-0.5">{tree(null, 0)}</div>
          <button type="button" className={`${navItem(notebookFilter === 'unfiled')} mt-1`} onClick={() => onSelectNotebook('unfiled')}>
            <FileText size={16} className="shrink-0 text-muted" /> Chưa phân loại
            <span className="ml-auto text-xs text-faint">{treeNotes.filter(note => note.notebook_id === null).length}</span>
          </button>
          {addingNotebook ? <div className="flex gap-1.5 mt-2">
            <input value={newNotebook} onChange={e => setNewNotebook(e.target.value)} placeholder="Tên notebook"
              className="flex-1 min-w-0 rounded-[10px] border border-line bg-surface px-2.5 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
              autoFocus onKeyDown={e => { if (e.key === 'Enter') { onCreateNotebook(); setAddingNotebook(false); } if (e.key === 'Escape') setAddingNotebook(false); }} />
            <button type="button" onClick={() => { onCreateNotebook(); setAddingNotebook(false); }} className="min-h-[36px] px-3 rounded-[10px] bg-accent text-white text-sm font-medium shrink-0">Thêm</button>
          </div> : <button type="button" onClick={() => setAddingNotebook(true)} className="w-full mt-1 flex items-center gap-2 px-2.5 py-2 rounded-[10px] text-sm text-muted hover:bg-hover">
            <Plus size={15} /> Thêm notebook
          </button>}
          <details className="hn-sidebar-group mt-2" open={!!tagFilter}>
            <summary><span>Tags</span><span className="text-xs text-faint">{tags.length}</span></summary>
            <div className="mt-1 max-h-40 overflow-y-auto">
              {tags.length === 0 && <p className="text-sm text-muted px-2.5 py-1">Chưa có tag nào.</p>}
              {tags.map(t => (
                <button key={t.name} type="button" onClick={() => setTagFilter(tagFilter === t.name ? '' : t.name)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] text-sm hover:bg-hover ${tagFilter === t.name ? 'bg-selected text-accentink font-medium' : ''}`}>
                  <Hash size={14} className="text-muted shrink-0" /><span className="truncate">{t.name}</span><span className="ml-auto text-xs text-faint">{t.count}</span>
                </button>
              ))}
            </div>
          </details>
          {installAvailable && <button type="button" onClick={onInstallApp} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover">
            <Download size={16} className="text-muted shrink-0" /> Cài HomeNotes
          </button>}
          {(syncPending > 0 || syncing) && <div className="px-2.5 py-1.5 text-xs text-warning">
            {syncing ? 'Đang đồng bộ…' : `${syncPending} ghi chú chờ đồng bộ`}
          </div>}
          <details className="hn-sidebar-group mt-2">
          <summary><span>Công cụ & dữ liệu</span></summary>
          <div className="mt-1">
          <button type="button" onClick={onOpenTemplates} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover">
            <LayoutTemplate size={16} className="text-muted shrink-0" /> Mẫu ghi chú
          </button>
          <label className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover cursor-pointer">
            <FileText size={16} className="text-muted shrink-0" /> Import Markdown (.md)
            <input type="file" accept=".md,.txt" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onImport(f); e.target.value = ''; }} />
          </label>
          <label title="Giữ cây thư mục thành notebook; hiện chỉ nhập file .md, bỏ qua thư mục _resources"
            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm ${folderImportBusy ? 'opacity-60 cursor-wait' : 'hover:bg-hover cursor-pointer'}`}>
            <FolderUp size={16} className="text-muted shrink-0" /> {folderImportBusy ? 'Đang import thư mục…' : 'Import thư mục Joplin'}
            <input type="file" accept=".md,text/markdown" multiple disabled={folderImportBusy} className="hidden"
              {...({ webkitdirectory: '', directory: '' } as any)}
              onChange={e => { if (e.target.files?.length) onImportFolder(e.target.files); e.target.value = ''; }} />
          </label>
          <a href="/api/export/all" className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover"><Download size={16} className="text-muted shrink-0" /> Export tất cả (JSON)</a>
          <a href="/api/export/zip" className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover"><Download size={16} className="text-muted shrink-0" /> Export tất cả (ZIP .md)</a>
          <button type="button" onClick={() => { onOpenAI(); onCloseMobile(); }} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm hover:bg-hover"><Sparkles size={16} className="text-muted shrink-0" /> AI Assistant</button>
          <button type="button" onClick={onOpenBackup} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-sm text-muted hover:bg-hover"><HardDrive size={16} /> Backup & Restore</button>
          </div>
          </details>
        </>
      )}
      <div className="mt-auto pt-4 border-t border-line hn-safe-bottom">
        <div className={`flex items-center gap-2.5 px-1 py-2 ${collapsed ? 'flex-col' : ''}`}>
          <span className="w-9 h-9 rounded-xl bg-accentsoft text-accentink inline-flex items-center justify-center text-sm font-bold shrink-0">{(user?.username || '?').slice(0, 1).toUpperCase()}</span>
          {!collapsed && <span className="text-sm font-semibold truncate">{user?.username}</span>}
          <span className={`flex gap-0.5 shrink-0 ${collapsed ? 'flex-col' : 'ml-auto'}`}>
            <button type="button" title="Bảo mật & 2FA" aria-label="Bảo mật và 2FA" onClick={onOpenSecurity} className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><Shield size={16} /></button>
            <button type="button" title="Đăng xuất" aria-label="Đăng xuất" onClick={onLogout} className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><LogOut size={16} /></button>
          </span>
        </div>
      </div>
    </div>
  );
}

export default memo(function Sidebar(props: SidebarProps & { desktop: boolean }) {
  const { mobileOpen, onCloseMobile, collapsed, width, desktop } = props;
  const drawerRef = useRef<HTMLElement>(null);
  useDialogFocus(mobileOpen, drawerRef, onCloseMobile);
  return (
    <>
      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-x-0 top-0 h-[var(--hn-workspace-height,100dvh)] z-40 xl:hidden">
          <div className="absolute inset-0 bg-black/45 anim-fade-in" onClick={onCloseMobile} />
          <aside ref={drawerRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Điều hướng ghi chú" className="hn-sidebar-surface hn-drawer absolute inset-y-0 left-0 w-[320px] max-w-[88vw] shadow-[var(--hn-shadow)] anim-fade-in flex flex-col">
            <div className="flex items-center justify-between px-4 py-1 shrink-0 border-b border-line">
              <span className="text-xs font-semibold uppercase tracking-widest text-muted">Điều hướng</span>
              <button type="button" aria-label="Đóng menu" onClick={onCloseMobile} className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[10px] hover:bg-hover"><X size={19} /></button>
            </div>
            <div className="flex-1 min-h-0"><SidebarBody {...props} collapsed={false} /></div>
          </aside>
        </div>
      )}
      {/* Desktop */}
      {desktop && <aside className="hn-sidebar-surface hidden xl:flex shrink-0 flex-col border-r border-line overflow-hidden" style={{ width: collapsed ? 68 : width, maxWidth: '28vw' }}>
        <SidebarBody {...props} />
      </aside>}
    </>
  );
});
