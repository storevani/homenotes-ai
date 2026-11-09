import { useEffect, useState } from 'react';
import type { Notebook } from '../lib/types';
import { Field, Modal, PrimaryButton, GhostButton, inputCls } from './ui';

export default function QuickCapture({ open, online, notebooks, defaultNotebookId, onClose, onSave }: {
  open: boolean; online: boolean; notebooks: Notebook[]; defaultNotebookId: number | null;
  onClose: () => void; onSave: (value: { title: string; content: string; notebook_id: number | null }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [notebookId, setNotebookId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setTitle(''); setContent(''); setNotebookId(defaultNotebookId === null ? '' : String(defaultNotebookId)); setBusy(false); setError(''); } }, [open, defaultNotebookId]);
  const save = async () => {
    if (!online || busy || (!title.trim() && !content.trim())) return;
    setBusy(true); setError('');
    try { await onSave({ title: title.trim() || 'Ghi chú nhanh', content, notebook_id: notebookId ? Number(notebookId) : null }); onClose(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Không tạo được ghi chú'); }
    finally { setBusy(false); }
  };
  return <Modal open={open} onClose={onClose} title="Ghi chú nhanh">
    <div className="space-y-3">
      {!online && <div className="rounded-[10px] bg-warningsoft text-warning px-3 py-2 text-sm">Quick Capture cần mạng. Nháp đang mở không bị gửi hoặc xóa.</div>}
      {error && <div className="rounded-[10px] bg-dangersoft text-danger px-3 py-2 text-sm">Không lưu được: {error}</div>}
      <Field label="Tiêu đề"><input className={inputCls} value={title} onChange={e => setTitle(e.target.value)} placeholder="Tiêu đề ngắn…" autoFocus /></Field>
      <Field label="Nội dung Markdown"><textarea className={`${inputCls} min-h-36 resize-y`} value={content} onChange={e => setContent(e.target.value)} placeholder="Ghi nhanh ý tưởng, việc cần làm…" /></Field>
      <Field label="Notebook"><select className={inputCls} value={notebookId} onChange={e => setNotebookId(e.target.value)}><option value="">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}</select></Field>
      <div className="flex justify-end gap-2 pt-2"><GhostButton onClick={onClose}>Hủy</GhostButton><PrimaryButton onClick={() => void save()} disabled={!online || busy || (!title.trim() && !content.trim())}>{busy ? 'Đang lưu…' : 'Tạo ghi chú'}</PrimaryButton></div>
    </div>
  </Modal>;
}
