import { useState } from 'react';
import { LayoutTemplate, Plus, Trash2, FileText } from 'lucide-react';
import type { Template } from '../lib/types';
import { PageIcon } from './PageIcon';
import { Modal, inputCls } from './ui';

// Template library: use a template to create a note, delete one, or save
// the currently open note as a reusable template. Templates store plain
// Markdown, so they never depend on the block editor.
export default function TemplatesModal({ open, onClose, templates, currentNoteTitle, onUse, onDelete, onSaveCurrent }: {
  open: boolean; onClose: () => void; templates: Template[];
  currentNoteTitle: string | null;
  onUse: (t: Template) => void; onDelete: (id: number) => void;
  onSaveCurrent: (title: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [saveTitle, setSaveTitle] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title="Mẫu ghi chú">
      <div className="max-h-[70dvh] overflow-y-auto -mx-1 px-1">
        {currentNoteTitle !== null && (
          <div className="rounded-[12px] border border-line bg-bg p-3 mb-3">
            <p className="text-sm font-medium mb-2">Lưu ghi chú hiện tại làm mẫu</p>
            <div className="flex gap-2">
              <input className={inputCls} value={saveTitle} onChange={e => setSaveTitle(e.target.value)}
                placeholder={currentNoteTitle || 'Tên mẫu'} aria-label="Tên mẫu mới" />
              <button type="button" className="min-h-[40px] px-3 rounded-[10px] bg-accent text-white text-sm font-medium shrink-0"
                onClick={() => { const t = saveTitle.trim() || currentNoteTitle || 'Mẫu mới'; onSaveCurrent(t); setSaveTitle(''); setSavedMsg(`Đã lưu mẫu “${t}”.`); }}>
                Lưu mẫu
              </button>
            </div>
            {savedMsg && <p className="text-xs text-success mt-2">{savedMsg}</p>}
          </div>
        )}
        {templates.length === 0 && (
          <p className="text-sm text-muted py-4 text-center">Chưa có mẫu nào. Lưu ghi chú hiện tại làm mẫu để dùng lại.</p>
        )}
        <div className="space-y-1.5">
          {templates.map(t => (
            <div key={t.id} className="flex items-center gap-2.5 rounded-[12px] border border-line bg-surface px-3 py-2.5">
              <PageIcon icon={t.icon} size={18} className="text-muted" />
              <button type="button" className="flex-1 min-w-0 text-left" onClick={() => onUse(t)} title="Tạo ghi chú mới từ mẫu này">
                <span className="block text-sm font-medium truncate">{t.title}</span>
                <span className="block text-xs text-muted truncate">{t.content.split('\n').find(l => l.trim()) || '—'}</span>
              </button>
              <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-accent text-white text-sm font-medium shrink-0" onClick={() => onUse(t)}>
                Dùng mẫu
              </button>
              <button type="button" aria-label={`Xóa mẫu ${t.title}`} title="Xóa mẫu"
                className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] shrink-0 ${confirmDelete === t.id ? 'bg-dangersoft text-danger' : 'text-muted hover:bg-hover'}`}
                onClick={() => {
                  if (confirmDelete === t.id) { onDelete(t.id); setConfirmDelete(null); }
                  else { setConfirmDelete(t.id); setTimeout(() => setConfirmDelete(c => (c === t.id ? null : c)), 3000); }
                }}>
                {confirmDelete === t.id ? <span className="text-xs font-medium px-1">Chắc chắn?</span> : <Trash2 size={15} />}
              </button>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted mt-3 flex items-center gap-1.5">
          <LayoutTemplate size={13} /> Mẫu lưu dưới dạng Markdown thuần — dùng được ở mọi chế độ soạn thảo.
          <FileText size={13} className="ml-1" /> Hỗ trợ <code className="px-1 rounded bg-hover">{'{{date}}'}</code> để chèn ngày hiện tại.
        </p>
      </div>
    </Modal>
  );
}
