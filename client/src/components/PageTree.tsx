import { useState } from 'react';
import { ChevronRight, ChevronDown, Plus, MoreHorizontal } from 'lucide-react';
import type { TreeNote } from '../lib/types';
import { PageIcon } from './PageIcon';
import MenuPopover from './MenuPopover';

type DropTarget = { id: number; pos: 'before' | 'inside' } | null;

function isDescendantOf(notes: TreeNote[], noteId: number, ancestorId: number): boolean {
  let cur = notes.find(n => n.id === noteId)?.parent_note_id ?? null;
  const seen = new Set<number>();
  while (cur !== null && !seen.has(cur)) {
    if (cur === ancestorId) return true;
    seen.add(cur);
    cur = notes.find(n => n.id === cur)?.parent_note_id ?? null;
  }
  return false;
}

export default function PageTree({ notes, selectedId, onSelect, onMove, onCreateChild, onOpenMoveMenu, dragId, onDragIdChange }: {
  notes: TreeNote[]; selectedId: number | null;
  onSelect: (n: TreeNote) => void;
  onMove: (dragId: number, parentId: number | null, beforeId: number | null, afterId: number | null, notebookId?: number | null) => void;
  onCreateChild: (parentId: number) => void;
  onOpenMoveMenu: (n: TreeNote) => void;
  // dragId lives in the Sidebar (shared by every PageTree) so a note can be
  // dragged across notebooks: per-tree state silently ignored cross-tree
  // drops, because the target tree never saw the drag start.
  dragId: number | null;
  onDragIdChange: (id: number | null) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const toggle = (id: number) => setCollapsed(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const sorted = (parentId: number | null) =>
    notes.filter(n => n.parent_note_id === parentId).sort((a, b) => (a.sort_order - b.sort_order) || (a.id - b.id));

  const handleDropOn = (target: TreeNote, pos: 'before' | 'inside') => {
    if (dragId === null || dragId === target.id) return;
    if (pos === 'inside' && isDescendantOf(notes, target.id, dragId)) return; // cycle guard (server also rejects)
    // The destination notebook is this tree's notebook: dropping a note onto
    // a row of another notebook must move it there (before that row / inside
    // it), not just re-sort it in its old notebook. When a parent is given
    // the server follows the parent; the notebook only matters for root drops.
    const treeNb = notes.length > 0 ? notes[0].notebook_id : null;
    if (pos === 'before') {
      const sibs = sorted(target.parent_note_id);
      const idx = sibs.findIndex(s => s.id === target.id);
      onMove(dragId, target.parent_note_id, target.id, idx > 0 ? sibs[idx - 1].id : null, treeNb);
    } else {
      onMove(dragId, target.id, null, null, treeNb);
    }
  };

  const rows = (parentId: number | null, depth: number): React.ReactNode[] => sorted(parentId).map(n => {
    const kids = sorted(n.id);
    const isCollapsed = collapsed.has(n.id);
    const isDropBefore = dropTarget?.id === n.id && dropTarget.pos === 'before';
    const isDropInside = dropTarget?.id === n.id && dropTarget.pos === 'inside';
    return (
      <div key={n.id}>
        <div
          draggable
          onDragStart={e => { e.dataTransfer.setData('text/plain', String(n.id)); e.dataTransfer.effectAllowed = 'move'; onDragIdChange(n.id); }}
          onDragEnd={() => { onDragIdChange(null); setDropTarget(null); }}
          onDragOver={e => {
            if (dragId === null || dragId === n.id) return;
            e.preventDefault(); e.dataTransfer.dropEffect = 'move';
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const pos = e.clientY < rect.top + rect.height * 0.4 ? 'before' : 'inside';
            if (dropTarget?.id !== n.id || dropTarget.pos !== pos) setDropTarget({ id: n.id, pos });
          }}
          onDragLeave={() => { if (dropTarget?.id === n.id) setDropTarget(null); }}
          onDrop={e => { e.preventDefault(); const pos = dropTarget?.id === n.id ? dropTarget.pos : 'inside'; setDropTarget(null); onDragIdChange(null); handleDropOn(n, pos); }}
          className={`group relative flex items-center gap-0.5 rounded-[10px] pr-1 ${selectedId === n.id ? 'bg-selected' : 'hover:bg-hover'} ${dragId === n.id ? 'opacity-50' : ''} ${isDropBefore ? 'border-t-2 border-accent' : ''} ${isDropInside ? 'bg-accentsoft' : ''}`}
          style={{ paddingLeft: depth * 14 }}
        >
          {kids.length > 0 ? (
            <button type="button" aria-label={isCollapsed ? 'Mở rộng' : 'Thu gọn'} onClick={e => { e.stopPropagation(); toggle(n.id); }}
              className="min-w-[22px] min-h-[28px] inline-flex items-center justify-center text-muted shrink-0">
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          ) : <span className="min-w-[22px] shrink-0" />}
          <button type="button" onClick={() => onSelect(n)}
            className={`flex-1 min-w-0 text-left px-1 py-2 text-sm truncate ${selectedId === n.id ? 'text-accentink font-medium' : ''}`}>
            <span className="inline-flex items-center gap-2 min-w-0 max-w-full">
              <PageIcon icon={n.icon} size={15} className="text-muted" />
              <span className="min-w-0 truncate">{n.title}</span>
            </span>
          </button>
          <span className="hidden group-hover:flex items-center shrink-0">
            <button type="button" title="Tạo trang con" aria-label={`Tạo trang con trong ${n.title}`} onClick={() => onCreateChild(n.id)}
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover">
              <Plus size={14} />
            </button>
            <button type="button" title="Tùy chọn trang" aria-label={`Tùy chọn cho ${n.title}`} aria-haspopup="menu" aria-expanded={menuFor === n.id}
              onClick={e => { setMenuAnchor(e.currentTarget); setMenuFor(menuFor === n.id ? null : n.id); }}
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover relative">
              <MoreHorizontal size={14} />
            </button>
          </span>
          <MenuPopover open={menuFor === n.id} anchorEl={menuAnchor} onClose={() => setMenuFor(null)} align="right" width={176} label={`Tùy chọn trang ${n.title}`}>
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuFor(null); onCreateChild(n.id); }}><Plus size={14} /> Trang con mới</button>
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setMenuFor(null); onOpenMoveMenu(n); }}>Di chuyển tới…</button>
          </MenuPopover>
        </div>
        {!isCollapsed && rows(n.id, depth + 1)}
      </div>
    );
  });

  return (
    <div
      onDragOver={e => { if (dragId !== null) e.preventDefault(); }}
      onDrop={e => {
        // Drop on empty tree area = move to the top level of this notebook.
        // The tree's notebook is explicit: without it the move endpoint
        // would keep the note in its old notebook.
        if (dragId === null) return;
        if ((e.target as HTMLElement).closest('[draggable="true"]')) return;
        e.preventDefault();
        const nbId = notes.length > 0 ? notes[0].notebook_id : null;
        onMove(dragId, null, null, null, nbId);
        onDragIdChange(null); setDropTarget(null);
      }}
    >
      {rows(null, 0)}
    </div>
  );
}
